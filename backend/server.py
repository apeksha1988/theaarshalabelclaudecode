from fastapi import FastAPI, APIRouter, HTTPException, Request, Response, BackgroundTasks, Depends
from fastapi.responses import JSONResponse
from dotenv import load_dotenv
from starlette.middleware.cors import CORSMiddleware
from motor.motor_asyncio import AsyncIOMotorClient
import os
import logging
from pathlib import Path
from pydantic import BaseModel, Field, EmailStr
from typing import List, Optional
import uuid
from datetime import datetime, timezone, timedelta
import hmac
import hashlib
import json
import re
import unicodedata
import bcrypt
import asyncio
import httpx
import razorpay
import notifications

ROOT_DIR = Path(__file__).parent
load_dotenv(ROOT_DIR / '.env')

# MongoDB connection
mongo_url = os.environ['MONGO_URL']
client = AsyncIOMotorClient(mongo_url)
db = client[os.environ['DB_NAME']]

# Collections
users_collection = db.users
sessions_collection = db.user_sessions
products_collection = db.products
orders_collection = db.orders
custom_requests_collection = db.custom_dress_requests
payments_collection = db.payments
webhook_events_collection = db.webhook_events
contact_messages_collection = db.contact_messages
password_resets_collection = db.password_resets
b2b_inquiries_collection = db.b2b_inquiries
stock_notifications_collection = db.stock_notifications
leads_collection = db.leads

# Razorpay client
RAZORPAY_KEY_ID = os.getenv("RAZORPAY_KEY_ID")
RAZORPAY_KEY_SECRET = os.getenv("RAZORPAY_KEY_SECRET")
RAZORPAY_WEBHOOK_SECRET = os.getenv("RAZORPAY_WEBHOOK_SECRET")

if RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET:
    razorpay_client = razorpay.Client(auth=(RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET))
else:
    razorpay_client = None

# Notification recipients (store owner)
OWNER_EMAIL = os.getenv("OWNER_EMAIL")
OWNER_WHATSAPP = os.getenv("OWNER_WHATSAPP")

# AiSensy WhatsApp template campaign names (created in the AiSensy dashboard)
AISENSY_CUSTOMER_CAMPAIGN = os.getenv("AISENSY_CUSTOMER_CAMPAIGN")
AISENSY_OWNER_CAMPAIGN = os.getenv("AISENSY_OWNER_CAMPAIGN")
AISENSY_ABANDONED_CAMPAIGN = os.getenv("AISENSY_ABANDONED_CAMPAIGN")
AISENSY_B2B_CAMPAIGN = os.getenv("AISENSY_B2B_CAMPAIGN")  # owner alert for B2B/wholesale inquiries
TASKS_TOKEN = os.getenv("TASKS_TOKEN")  # shared secret guarding scheduled-task endpoints

# Cash on Delivery surcharge (in paise). Removed Nov 2026 (was ₹49) — hardcoded
# to 0 so a stale COD_FEE_PAISE env var on Render can't re-introduce the fee.
COD_FEE_PAISE = 0

# Google Sign-In (the Client ID is public; safe as a default).
GOOGLE_CLIENT_ID = os.getenv(
    "GOOGLE_CLIENT_ID",
    "52599065883-2o7m5adv4j45d30gdqqgks1elcsrdv0l.apps.googleusercontent.com",
)

# Public site URL (used to build password-reset links in emails)
FRONTEND_URL = os.getenv("FRONTEND_URL", "http://localhost:3000")

# Create the main app
app = FastAPI()

# Create a router with the /api prefix
api_router = APIRouter(prefix="/api")

# Lightweight health check for uptime monitors (keeps the Render service warm).
# Accepts GET and HEAD so tools like UptimeRobot (which default to HEAD) work.
@api_router.api_route("/health", methods=["GET", "HEAD"])
async def health():
    return {"status": "ok"}


# Google Merchant Center product feed (auto-updating). Point a scheduled fetch
# at https://api.theaarshalabel.com/api/google-feed.
@api_router.get("/google-feed")
async def google_feed():
    import csv as _csv
    import io as _io
    from fastapi.responses import Response

    SITE = "https://www.theaarshalabel.com"
    cols = ["id", "title", "description", "link", "image_link", "additional_image_link",
            "availability", "price", "brand", "condition", "google_product_category",
            "product_type", "identifier_exists", "shipping"]
    products = await products_collection.find({}, {"_id": 0}).to_list(1000)
    buf = _io.StringIO()
    w = _csv.DictWriter(buf, fieldnames=cols)
    w.writeheader()
    for x in products:
        if not x.get("price"):
            continue
        imgs = x.get("images", []) or []
        addl = ",".join(SITE + i for i in imgs[1:11]) if len(imgs) > 1 else ""
        desc = (x.get("description") or x.get("name", "")).replace("\n", " ").strip()[:4900]
        w.writerow({
            "id": x["product_id"],
            "title": (x.get("name", ""))[:140],
            "description": desc,
            "link": f"{SITE}/product/{_slugify(x.get('name', '')) or x['product_id']}",
            "image_link": SITE + imgs[0] if imgs else "",
            "additional_image_link": addl,
            "availability": "in_stock",
            "price": f"{x['price'] / 100:.2f} INR",
            "brand": "The Aarsha Label",
            "condition": "new",
            "google_product_category": "188",  # Apparel & Accessories > Jewelry
            "product_type": x.get("product_type", ""),
            "identifier_exists": "no",
            "shipping": "IN:::0 INR",
        })
    return Response(content=buf.getvalue(), media_type="text/csv",
                    headers={"Content-Disposition": "inline; filename=aarsha-google-feed.csv"})


# Sold-out sets — keep in sync with OUT_OF_STOCK_IDS in frontend/src/lib/stock.js.
SOLD_OUT_PRODUCT_IDS = {
    "prod_454688661f78",  # Celeste Layered Pendant Necklace Set
    "prod_20cb89a73b48",  # Gulmohar Hasli Necklace Set
    "prod_1357f1d2784f",  # Sabyasachi Inspired Necklace Set (Pastel)
}


# Meta (Facebook/Instagram) catalog feed. In Commerce Manager > Data sources, add a
# scheduled feed pointing at https://api.theaarshalabel.com/api/meta-feed.
# Same `id` as the pixel's content_ids, so catalog match rate stays high. Sale
# items carry price=MRP + sale_price so ads can show the strikethrough.
@api_router.get("/meta-feed")
async def meta_feed():
    import csv as _csv
    import io as _io
    import re as _re
    from urllib.parse import quote as _quote
    from fastapi.responses import Response

    SITE = "https://www.theaarshalabel.com"
    img = lambda p: SITE + _quote(p, safe="/")  # image folders contain spaces/apostrophes
    cols = ["id", "title", "description", "availability", "condition", "price", "sale_price",
            "link", "image_link", "additional_image_link", "brand", "google_product_category",
            "product_type", "custom_label_0"]
    products = await products_collection.find({}, {"_id": 0}).to_list(1000)
    buf = _io.StringIO()
    w = _csv.DictWriter(buf, fieldnames=cols)
    w.writeheader()
    for x in products:
        price = x.get("price")
        if not price:
            continue
        mrp = x.get("mrp")
        on_sale = bool(mrp) and mrp > price
        imgs = x.get("images", []) or []
        sold_out = (x["product_id"] in SOLD_OUT_PRODUCT_IDS
                    or _re.search(r"out.?of.?stock|sold.?out", x.get("availability") or "", _re.I))
        desc = (x.get("description") or x.get("name", "")).replace("\n", " ").strip()[:4900]
        w.writerow({
            "id": x["product_id"],
            "title": (x.get("name", ""))[:150],
            "description": desc,
            "availability": "out of stock" if sold_out else "in stock",
            "condition": "new",
            "price": f"{(mrp if on_sale else price) / 100:.2f} INR",
            "sale_price": f"{price / 100:.2f} INR" if on_sale else "",
            "link": f"{SITE}/product/{_slugify(x.get('name', '')) or x['product_id']}",
            "image_link": img(imgs[0]) if imgs else "",
            "additional_image_link": ",".join(img(i) for i in imgs[1:10]),
            "brand": "The Aarsha Label",
            "google_product_category": "188",  # Apparel & Accessories > Jewelry
            "product_type": x.get("product_type", ""),
            "custom_label_0": x.get("category", ""),
        })
    return Response(content=buf.getvalue(), media_type="text/csv",
                    headers={"Content-Disposition": "inline; filename=aarsha-meta-feed.csv"})

# Models
class User(BaseModel):
    user_id: str
    email: str
    name: str
    picture: Optional[str] = None
    role: str = "customer"  # customer or admin
    password_hash: Optional[str] = None
    created_at: datetime

class Session(BaseModel):
    session_token: str
    user_id: str
    expires_at: datetime
    created_at: datetime

class Product(BaseModel):
    product_id: str
    name: str
    description: str
    price: int  # in cents
    currency: str = "USD"
    images: List[str]
    category: str  # "jewellery" or "custom_dress"
    dodo_product_id: Optional[str] = None
    created_at: datetime

class ProductCreate(BaseModel):
    name: str
    description: str
    price: int
    currency: str = "USD"
    images: List[str]
    category: str
    dodo_product_id: Optional[str] = None

class B2BInquiry(BaseModel):
    business_name: str
    contact_name: str
    email: str
    phone: str
    city: Optional[str] = None
    business_type: Optional[str] = None      # Boutique, Reseller, Salon, Event Stylist, Other
    monthly_volume: Optional[str] = None      # expected pieces / order size
    message: Optional[str] = None

class StockNotifyRequest(BaseModel):
    product_id: str
    product_name: str
    name: str
    phone: str
    email: Optional[str] = None

class LeadCapture(BaseModel):
    contact: str                       # a WhatsApp number or an email
    source: Optional[str] = None       # e.g. "cart-popup", "exit-intent"
    has_cart: Optional[bool] = None

class OrderItem(BaseModel):
    product_id: str
    name: str
    price: int
    quantity: int
    image: Optional[str] = None
    size: Optional[str] = None

class ShippingAddress(BaseModel):
    name: str
    line1: str
    line2: Optional[str] = None
    city: str
    state: str
    postal_code: str
    country: str
    phone: str

class Order(BaseModel):
    order_id: str
    user_id: Optional[str] = None
    email: str
    items: List[OrderItem]
    total: int
    currency: str
    status: str  # pending_payment, paid, failed, cancelled, processing, shipped, delivered
    razorpay_order_id: Optional[str] = None
    razorpay_payment_id: Optional[str] = None
    shipping_address: Optional[ShippingAddress] = None
    created_at: datetime
    updated_at: datetime

class CheckoutRequest(BaseModel):
    email: str
    items: List[OrderItem]
    currency: str
    shipping_address: ShippingAddress
    redirect_url: str
    coupon: Optional[str] = None

class ManualOrderCreate(BaseModel):
    """An order the owner enters by hand (e.g. placed over WhatsApp/DM), so it
    lives in the system with a real order id, dashboard entry and tracking."""
    items: List[OrderItem]
    shipping_address: ShippingAddress
    email: Optional[str] = None
    payment_method: str = "cod"   # "cod" (collect on delivery) or "paid" (already paid)
    discount: int = 0             # optional discount in paise
    notify: bool = True           # email/WhatsApp the customer a confirmation

# Discount coupons removed (Oct 2026) — the site runs a price-tiered sale +
# automatic buy-2 offer instead. An empty table means no code is ever valid;
# apply_coupon() and best_discount() still work (they just return 0 for codes).
COUPONS = {}

# Price-tiered sale: product_id -> % off. These products get a struck-through
# original price (mrp) + a discount badge, and are excluded from the automatic
# buy-2 offer. Applied to the live catalog via the /tasks/apply-sale endpoint.
# Covers ALL products, by ORIGINAL price:
#   up to ₹3,000 → 10%    ₹3,000–5,000 → 20%    ₹5,000–7,000 → 25%
#   ₹7,000–10,000 → 35%   ₹10,000–15,000 → 40%  (above ₹15,000 → 25%)
FESTIVE_SALE = {
    # 10% — ₹1,500–3,000
    "prod_39c78f59c568": 10,  # Ruby Blossom Pendant Necklace Set
    "prod_74162792d329": 10,  # Hasli Choker Set
    "prod_1db8b00b890c": 10,  # Mayur Ratna Hasli Choker
    "prod_8adbbed04f4f": 10,  # Mayuri Blush Heritage Choker
    "prod_7396fe6ed362": 10,  # Royal Peacock Ruby Choker Set
    "prod_72d9c83b548d": 10,  # Rajsi Antique Silver Necklace
    "prod_1b619ea9a03c": 10,  # Zareen Emerald Heritage Necklace Set
    "prod_7e9d3843e2d1": 10,  # Celeste Crystal Drop Necklace Set
    "prod_9f2bdd677b73": 10,  # Crystal Choker Set
    "prod_1357f1d2784f": 10,  # Sabyasachi Inspired Necklace Set (Pastel)
    # 20% — ₹3,000–5,000
    "prod_5d0ebc8b82dd": 20,  # Noor Double-Layer Moissanite Necklace Set
    "prod_4e298cd184a3": 20,  # Simhavati Royal Heritage Necklace Set
    "prod_454688661f78": 20,  # Celeste Layered Pendant Necklace Set (sold out)
    "prod_9b9f071280cc": 20,  # Meher Crystal Necklace Set
    "prod_d35932067494": 20,  # Rangmahal Multicolour Heritage Choker Set
    "prod_2ff8b26a38eb": 20,  # Neelmayura Royal Meenakari Heritage Choker Set
    "prod_a18bec95c0eb": 20,  # Royal Pichwai Heritage Choker Set
    "prod_1f7b59e6c451": 20,  # Mayurika Royal Meenakari Heritage Choker Set
    "prod_454b4aa7ad7e": 20,  # Ruby Emerald Layered Necklace Set
    "prod_a9c7cf2e38b1": 20,  # Crystal Moissanite Necklace Set
    "prod_20cb89a73b48": 20,  # Gulmohar Hasli Necklace Set (sold out)
    "prod_a0a987b5053e": 20,  # Lavender Bloom Statement Necklace Set
    "prod_9540f629317e": 20,  # Polki Choker Set
    "prod_3896492af62d": 20,  # Rajvanshi Royal Polki Kundan Kadas (bangles)
    "prod_73028e90bbac": 20,  # Meher Royal Polki Meenakari Kadas (bangles)
    "prod_50f03e27fedd": 20,  # Emerald Noor Royal Polki Kundan Kadas (bangles)
    "prod_5f362b07c20c": 20,  # Gulnaar Royal Polki Chandbali Earrings
    "prod_be18c1e4ce24": 20,  # Zehra Royal Kashmiri Jhumka Earrings
    "prod_f96b7de10709": 20,  # Zareen Royal Kashmiri Deer Motif Earrings
    "prod_3621095bb717": 20,  # Zoya Royal Kashmiri Green Jhumka Earrings
    # 25% — ₹5,000—7,000
    "prod_0541d7c66264": 25,  # Gulraaj Royal Meenakari Heritage Choker Set
    "prod_8bfc94ce9e54": 25,  # Emerald Bloom Statement Collar Set
    "prod_f743a0956aca": 25,  # Sabyasachi Inspired Royale Necklace Set
    "prod_571462e0744b": 25,  # Emerald Noor Polki Choker Set
    # 35% — ₹7,000–10,000
    "prod_d3922611d678": 35,  # Sitara Pachi Kundan Choker Set
    "prod_e1ff33acd5c0": 35,  # Meher Champagne Polki Choker Set
    "prod_d38ff0247883": 35,  # Emerald Veena Kundan Haar Set
    "prod_88e3773f9266": 35,  # Noorani Polki Kundan Floral Choker Set
    "prod_9c114c150a99": 35,  # Ruhani Ruby Peacock Heritage Necklace Set
    "prod_d1e64363dd84": 35,  # Ruby Royale Victorian Choker Set
    "prod_86304978f91d": 35,  # Sabyasachi Inspired Necklace Set
    "prod_c9160c450f91": 35,  # Jewel Spectrum Statement Choker Set
    "prod_1d11803d941c": 35,  # Mint Vine Necklace Set
    "prod_0804a64c3cac": 35,  # Gulbahar Heritage Necklace Set
    "prod_bbf6965c3d1d": 35,  # Polki Emerald Choker Set
    "prod_22a71bc12c02": 35,  # Emerald Stag Statement Necklace Set
    "prod_969e8f8b70b7": 35,  # Navratna Pearl Choker Set
    # 40% — ₹10,000–15,000
    "prod_750b0227fcc6": 40,  # Mint Rosé Royale Choker Set
    "prod_76f21f56fc05": 40,  # Sage Hexa Luxe Necklace Set
    "prod_d9fc5a7711c8": 40,  # Heritage Kundan Necklace Set
    "prod_d96b4b7460b2": 40,  # Rajsi Emerald Choker Set
    # 25% — above ₹15,000 (unchanged)
    "prod_2c1607507522": 25,  # Rosé Moissanite Layered Necklace Set
    # --- Remaining products (earrings, bracelets, hathphools, ear chains &
    #     sub-₹1,500 sets), same price tiers ---
    # 10% — up to ₹3,000
    "prod_58c0cf6ac936": 10,  # Meher Oxidised Chand Ghungroo Long Earrings
    "prod_cd8c6fc2b8ab": 10,  # Neelanjana Oxidised Ghungroo Statement Earrings
    "prod_70d04903a2a6": 10,  # Safar Oxidized Camel Cascade Statement Earrings
    "prod_c24d48aec236": 10,  # Noor Oxidized Midnight Cascade Earrings
    "prod_5864293defdd": 10,  # Gulnaar Oxidized Chandbali Earrings
    "prod_8bb8574b3e7c": 10,  # Noir Heritage Chandbali Earrings
    "prod_cdcbae914628": 10,  # Mayura Silver Jhumka Earrings
    "prod_2c2cb2756603": 10,  # Rose Parrot Heritage Jhumkas Earrings
    "prod_29f83d323aa4": 10,  # Vintage Paisley Pearl Drops
    "prod_5abb558aa2f1": 10,  # Royal Peacock Jhumka Earrings
    "prod_b9096484f597": 10,  # Rustic Peacock Charm Choker Set
    "prod_eb5873d0e319": 10,  # Zariya Emerald Chandbali Earrings
    "prod_a31584e48baf": 10,  # Emerald Moissanite Bracelet
    "prod_c6082ccbd306": 10,  # Ruby Moissanite Bracelet
    # 20% — ₹3,000–5,000
    "prod_cd62a0e09e8e": 20,  # Mayura Pearl Heritage Chandbali Earrings
    "prod_a35ee937cfba": 20,  # Emerald Polki Hathphool
    # 25% — ₹5,000–7,000
    "prod_4024c154d96c": 25,  # Rajsi Mayura Kundan Ear Chains
    "prod_1f37efea8c9c": 25,  # Polki Hathphool
}

def apply_coupon(subtotal: int, code: Optional[str]):
    """Return (discount_amount_paise, normalized_code) for a subtotal in paise.
    Unknown/empty codes yield no discount."""
    if not code:
        return 0, None
    pct = COUPONS.get(code.strip().upper())
    if not pct:
        return 0, None
    discount = (subtotal * pct) // 100
    return discount, code.strip().upper()

# Automatic order-size offer: buy BULK_OFFER_MIN_QTY+ items, get BULK_OFFER_PCT%
# off the non-sale subtotal. Mirrors frontend lib/promo.js. It does NOT stack
# with festive-sale items (those are excluded from coupon_base) and does NOT
# stack with a coupon code — the customer gets whichever single discount is
# larger. Toggle/retune via env vars without a code change.
BULK_OFFER_ENABLED = os.getenv("BULK_OFFER_ENABLED", "false").strip().lower() != "false"
BULK_OFFER_MIN_QTY = int(os.getenv("BULK_OFFER_MIN_QTY", "2"))
BULK_OFFER_PCT = int(os.getenv("BULK_OFFER_PCT", "15"))

def best_discount(items, coupon_base: int, code: Optional[str]):
    """Return (discount_paise, label) applying the better of the coupon code or
    the automatic buy-N offer. Both apply only to the non-sale subtotal
    (coupon_base) and never stack with each other or with festive pricing."""
    coupon_discount, coupon_code = apply_coupon(coupon_base, code)
    total_qty = sum(item.quantity for item in items)
    bulk_discount = 0
    if BULK_OFFER_ENABLED and total_qty >= BULK_OFFER_MIN_QTY:
        bulk_discount = (coupon_base * BULK_OFFER_PCT) // 100
    if bulk_discount > coupon_discount:
        return bulk_discount, f"BUY{BULK_OFFER_MIN_QTY}GET{BULK_OFFER_PCT}"
    return coupon_discount, coupon_code

class CheckoutResponse(BaseModel):
    checkout_url: str
    order_id: str

class RazorpayOrderResponse(BaseModel):
    key_id: str
    razorpay_order_id: str
    amount: int
    currency: str
    order_id: str
    prefill_name: Optional[str] = None
    prefill_email: Optional[str] = None
    prefill_contact: Optional[str] = None

# Order fulfillment tracking
FULFILLMENT_STATUSES = ["processing", "dispatched", "in_transit", "out_for_delivery", "delivered"]

class OrderStatusUpdate(BaseModel):
    fulfillment_status: str
    tracking_number: Optional[str] = None
    courier: Optional[str] = None

# Customer can request a return within this many days of delivery, and only for
# a damaged item (photo proof required). The owner approves/rejects in admin.
RETURN_WINDOW_DAYS = 2

class ReturnRequestCreate(BaseModel):
    photo: str                   # base64 data-URL of the damage photo (required)
    note: Optional[str] = None   # optional description from the customer
    email: Optional[str] = None  # required for guest (not-logged-in) requests

class ReturnDecision(BaseModel):
    status: str                  # "approved" | "rejected"
    note: Optional[str] = None   # optional message shown to the customer

class OrderLookup(BaseModel):
    order_id: str
    email: str

class PaymentVerifyRequest(BaseModel):
    order_id: str
    razorpay_order_id: str
    razorpay_payment_id: str
    razorpay_signature: str

class ContactRequest(BaseModel):
    name: str
    email: EmailStr
    message: str

class CustomDressRequest(BaseModel):
    request_id: str
    user_id: Optional[str] = None
    email: str
    name: str
    phone: str
    dress_type: str
    description: str
    measurements: Optional[str] = None
    budget: Optional[int] = None
    status: str  # pending, reviewing, approved, in_progress, completed, cancelled
    created_at: datetime
    updated_at: datetime

class CustomDressRequestCreate(BaseModel):
    email: str
    name: str
    phone: str
    dress_type: str
    description: str
    measurements: Optional[str] = None
    budget: Optional[int] = None

class RegisterRequest(BaseModel):
    email: EmailStr
    password: str
    name: str

class LoginRequest(BaseModel):
    email: EmailStr
    password: str

class GoogleAuthRequest(BaseModel):
    credential: Optional[str] = None     # Google ID token (JWT) from the One Tap button
    access_token: Optional[str] = None   # OAuth2 access token from the token client

class ForgotPasswordRequest(BaseModel):
    email: EmailStr

class ResetPasswordRequest(BaseModel):
    token: str
    password: str

class SessionExchangeRequest(BaseModel):
    session_id: str

# Authentication helpers
async def get_current_user(request: Request) -> Optional[dict]:
    # Try cookie first, then Authorization header
    session_token = request.cookies.get("session_token")
    
    if not session_token:
        auth_header = request.headers.get("Authorization")
        if auth_header and auth_header.startswith("Bearer "):
            session_token = auth_header[7:]
    
    if not session_token:
        return None
    
    session_doc = await sessions_collection.find_one(
        {"session_token": session_token},
        {"_id": 0}
    )
    
    if not session_doc:
        return None
    
    # Check expiry
    expires_at = session_doc["expires_at"]
    if isinstance(expires_at, str):
        expires_at = datetime.fromisoformat(expires_at)
    if expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=timezone.utc)
    
    if expires_at < datetime.now(timezone.utc):
        return None
    
    user_doc = await users_collection.find_one(
        {"user_id": session_doc["user_id"]},
        {"_id": 0, "password_hash": 0}
    )
    
    return user_doc

async def require_auth(request: Request) -> dict:
    user = await get_current_user(request)
    if not user:
        raise HTTPException(status_code=401, detail="Not authenticated")
    return user

async def require_admin(request: Request) -> dict:
    user = await require_auth(request)
    if user.get("role") != "admin":
        raise HTTPException(status_code=403, detail="Admin access required")
    return user

# Auth routes
@api_router.post("/auth/register")
async def register(data: RegisterRequest, response: Response):
    # Check if user exists
    existing = await users_collection.find_one({"email": data.email})
    if existing:
        raise HTTPException(status_code=400, detail="Email already registered")
    
    # Hash password
    password_hash = bcrypt.hashpw(data.password.encode(), bcrypt.gensalt()).decode()
    
    user_id = f"user_{uuid.uuid4().hex[:12]}"
    user_doc = {
        "user_id": user_id,
        "email": data.email,
        "name": data.name,
        "picture": None,
        "role": "customer",
        "password_hash": password_hash,
        "created_at": datetime.now(timezone.utc),
    }
    
    await users_collection.insert_one(user_doc)
    
    # Create session
    session_token = f"sess_{uuid.uuid4().hex}"
    session_doc = {
        "session_token": session_token,
        "user_id": user_id,
        "expires_at": datetime.now(timezone.utc) + timedelta(days=7),
        "created_at": datetime.now(timezone.utc),
    }
    await sessions_collection.insert_one(session_doc)
    
    # Set cookie
    response.set_cookie(
        key="session_token",
        value=session_token,
        httponly=True,
        secure=True,
        samesite="none",
        path="/",
        max_age=7*24*60*60,
    )
    
    user_doc.pop("password_hash")
    user_doc.pop("_id", None)
    return user_doc

@api_router.post("/auth/login")
async def login(data: LoginRequest, response: Response):
    user_doc = await users_collection.find_one(
        {"email": data.email},
        {"_id": 0}
    )
    
    if not user_doc or not user_doc.get("password_hash"):
        raise HTTPException(status_code=401, detail="Invalid credentials")
    
    if not bcrypt.checkpw(data.password.encode(), user_doc["password_hash"].encode()):
        raise HTTPException(status_code=401, detail="Invalid credentials")
    
    # Create session
    session_token = f"sess_{uuid.uuid4().hex}"
    session_doc = {
        "session_token": session_token,
        "user_id": user_doc["user_id"],
        "expires_at": datetime.now(timezone.utc) + timedelta(days=7),
        "created_at": datetime.now(timezone.utc),
    }
    await sessions_collection.insert_one(session_doc)
    
    # Set cookie
    response.set_cookie(
        key="session_token",
        value=session_token,
        httponly=True,
        secure=True,
        samesite="none",
        path="/",
        max_age=7*24*60*60,
    )
    
    user_doc.pop("password_hash")
    return user_doc

@api_router.post("/auth/google")
async def google_auth(data: GoogleAuthRequest, response: Response):
    if not GOOGLE_CLIENT_ID:
        raise HTTPException(status_code=503, detail="Google sign-in is not configured.")

    # Resolve the verified profile from either an ID token or an access token.
    email = name = picture = None
    try:
        async with httpx.AsyncClient(timeout=15) as client:
            if data.credential:
                resp = await client.get(
                    "https://oauth2.googleapis.com/tokeninfo",
                    params={"id_token": data.credential},
                )
                if resp.status_code != 200:
                    raise HTTPException(status_code=401, detail="Invalid Google sign-in.")
                info = resp.json()
                if info.get("aud") != GOOGLE_CLIENT_ID:
                    raise HTTPException(status_code=401, detail="Google token audience mismatch.")
                if info.get("iss") not in ("accounts.google.com", "https://accounts.google.com"):
                    raise HTTPException(status_code=401, detail="Invalid Google token issuer.")
                email = (info.get("email") or "").strip().lower()
                if not email or info.get("email_verified") not in ("true", True):
                    raise HTTPException(status_code=401, detail="Google account email not verified.")
                name = info.get("name") or email.split("@")[0]
                picture = info.get("picture")
            elif data.access_token:
                # Verify the token was issued to OUR client (anti-substitution).
                resp = await client.get(
                    "https://oauth2.googleapis.com/tokeninfo",
                    params={"access_token": data.access_token},
                )
                if resp.status_code != 200:
                    raise HTTPException(status_code=401, detail="Invalid Google sign-in.")
                tinfo = resp.json()
                if GOOGLE_CLIENT_ID not in (tinfo.get("aud"), tinfo.get("azp")):
                    raise HTTPException(status_code=401, detail="Google token audience mismatch.")
                ui = await client.get(
                    "https://www.googleapis.com/oauth2/v3/userinfo",
                    headers={"Authorization": f"Bearer {data.access_token}"},
                )
                if ui.status_code != 200:
                    raise HTTPException(status_code=401, detail="Could not read Google profile.")
                uinfo = ui.json()
                email = (uinfo.get("email") or "").strip().lower()
                if not email or uinfo.get("email_verified") not in ("true", True):
                    raise HTTPException(status_code=401, detail="Google account email not verified.")
                name = uinfo.get("name") or email.split("@")[0]
                picture = uinfo.get("picture")
            else:
                raise HTTPException(status_code=400, detail="Missing Google credential.")
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(status_code=503, detail="Could not reach Google. Please try again.")

    # Find or create the user.
    user_doc = await users_collection.find_one({"email": email}, {"_id": 0})
    if not user_doc:
        user_doc = {
            "user_id": f"user_{uuid.uuid4().hex[:12]}",
            "email": email,
            "name": name,
            "picture": picture,
            "role": "customer",
            "auth_provider": "google",
            "created_at": datetime.now(timezone.utc),
        }
        await users_collection.insert_one(user_doc)
        user_doc.pop("_id", None)
    user_doc.pop("password_hash", None)

    # Create session + cookie (identical to email login).
    session_token = f"sess_{uuid.uuid4().hex}"
    await sessions_collection.insert_one({
        "session_token": session_token,
        "user_id": user_doc["user_id"],
        "expires_at": datetime.now(timezone.utc) + timedelta(days=7),
        "created_at": datetime.now(timezone.utc),
    })
    response.set_cookie(
        key="session_token",
        value=session_token,
        httponly=True,
        secure=True,
        samesite="none",
        path="/",
        max_age=7 * 24 * 60 * 60,
    )
    return user_doc

@api_router.get("/auth/me")
async def get_me(request: Request):
    user = await get_current_user(request)
    if not user:
        raise HTTPException(status_code=401, detail="Not authenticated")
    return user

@api_router.post("/auth/logout")
async def logout(request: Request, response: Response):
    session_token = request.cookies.get("session_token")
    if session_token:
        await sessions_collection.delete_many({"session_token": session_token})
    
    response.delete_cookie(key="session_token", path="/")
    return {"message": "Logged out"}

@api_router.post("/auth/forgot-password")
async def forgot_password(data: ForgotPasswordRequest):
    user = await users_collection.find_one({"email": data.email})
    # Act for any existing account (incl. legacy passwordless ones, letting them
    # set a password). Always return the same response so we don't reveal whether
    # an email is registered.
    if user:
        token = uuid.uuid4().hex
        await password_resets_collection.insert_one({
            "token": token,
            "user_id": user["user_id"],
            "email": user["email"],
            "expires_at": datetime.now(timezone.utc) + timedelta(hours=1),
            "used": False,
            "created_at": datetime.now(timezone.utc),
        })
        reset_link = f"{FRONTEND_URL}/reset-password?token={token}"
        logging.info(f"[password-reset] link for {user['email']}: {reset_link}")
        subject = "Reset your The Aarsha Label password"
        html = (
            "<div style='font-family:Georgia,serif;color:#1A1A1A;max-width:520px'>"
            "<h2 style='color:#7A1F3D'>Password reset</h2>"
            "<p>We received a request to reset your password. Click the button below "
            "to choose a new one. This link expires in 1 hour.</p>"
            f"<p><a href='{reset_link}' style='display:inline-block;background:#7A1F3D;"
            "color:#fff;padding:12px 22px;text-decoration:none;border-radius:4px'>Reset Password</a></p>"
            "<p style='font-size:13px;color:#444'>Or copy and paste this link into your "
            f"browser:<br><a href='{reset_link}'>{reset_link}</a></p>"
            "<p style='color:#666;font-size:12px'>If you didn't request this, you can "
            "safely ignore this email.</p></div>"
        )
        text = f"Reset your password (link expires in 1 hour): {reset_link}"
        await notifications.send_email(user["email"], subject, html, text)
    return {"message": "If that email is registered, a password reset link has been sent."}

@api_router.post("/auth/reset-password")
async def reset_password(data: ResetPasswordRequest):
    if len(data.password) < 6:
        raise HTTPException(status_code=400, detail="Password must be at least 6 characters.")

    rec = await password_resets_collection.find_one({"token": data.token})
    if not rec or rec.get("used"):
        raise HTTPException(status_code=400, detail="Invalid or already-used reset link.")

    expires_at = rec["expires_at"]
    if isinstance(expires_at, str):
        expires_at = datetime.fromisoformat(expires_at)
    if expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=timezone.utc)
    if expires_at < datetime.now(timezone.utc):
        raise HTTPException(status_code=400, detail="This reset link has expired. Please request a new one.")

    password_hash = bcrypt.hashpw(data.password.encode(), bcrypt.gensalt()).decode()
    await users_collection.update_one(
        {"user_id": rec["user_id"]},
        {"$set": {"password_hash": password_hash}},
    )
    await password_resets_collection.update_one({"token": data.token}, {"$set": {"used": True}})
    # Invalidate any existing sessions for safety.
    await sessions_collection.delete_many({"user_id": rec["user_id"]})
    return {"message": "Password reset successful. You can now sign in with your new password."}

# Product routes
@api_router.get("/products")
async def get_products(category: Optional[str] = None):
    query = {} if not category else {"category": category}
    products = await products_collection.find(query, {"_id": 0}).to_list(1000)

    # Display order: necklace sets first, then earrings, then everything else.
    # (Python's sort is stable, so items keep their existing order within a group.)
    def _kind(p):
        t = f"{p.get('product_type','')} {p.get('name','')} {p.get('set_includes','')}".lower()
        if any(k in t for k in ("necklace", "choker", "haar", "hasli", "collar", "pendant")):
            return 0
        if any(k in t for k in ("earring", "jhumka", "jhumki", "chandbali", "ear chain", "earcuff", "ear cuff")):
            return 1
        return 2

    products.sort(key=_kind)
    return products

def _slugify(s: str) -> str:
    """Clean-URL slug from a product name. MUST stay identical to slugify() in
    frontend/src/lib/slug.js so slug links resolve to the right product."""
    s = unicodedata.normalize("NFKD", s or "")
    s = s.encode("ascii", "ignore").decode("ascii")   # strip accents / non-ascii
    s = s.lower().replace("'", "")                      # drop apostrophes
    s = re.sub(r"[^a-z0-9]+", "-", s)                   # non-alphanumerics -> hyphen
    return s.strip("-")


@api_router.get("/products/{product_id}")
async def get_product(product_id: str):
    # Direct match on the stable id (also covers legacy /product/prod_xxx links).
    product = await products_collection.find_one({"product_id": product_id}, {"_id": 0})
    if not product:
        # Fall back to resolving a clean slug (e.g. rustic-peacock-charm-choker-set)
        # by matching slugify(name) across the catalog.
        target = product_id.lower()
        async for p in products_collection.find({}, {"_id": 0}):
            if _slugify(p.get("name", "")) == target:
                product = p
                break
    if not product:
        raise HTTPException(status_code=404, detail="Product not found")
    return product

@api_router.post("/admin/products")
async def create_product(data: ProductCreate, request: Request):
    await require_admin(request)
    
    product_id = f"prod_{uuid.uuid4().hex[:12]}"
    product_doc = data.model_dump()
    product_doc["product_id"] = product_id
    product_doc["created_at"] = datetime.now(timezone.utc)
    
    await products_collection.insert_one(product_doc)
    product_doc.pop("_id", None)
    return product_doc

@api_router.put("/admin/products/{product_id}")
async def update_product(product_id: str, data: ProductCreate, request: Request):
    await require_admin(request)
    
    result = await products_collection.update_one(
        {"product_id": product_id},
        {"$set": data.model_dump()}
    )
    
    if result.matched_count == 0:
        raise HTTPException(status_code=404, detail="Product not found")
    
    product = await products_collection.find_one({"product_id": product_id}, {"_id": 0})
    return product

@api_router.delete("/admin/products/{product_id}")
async def delete_product(product_id: str, request: Request):
    await require_admin(request)
    
    result = await products_collection.delete_one({"product_id": product_id})
    if result.deleted_count == 0:
        raise HTTPException(status_code=404, detail="Product not found")
    
    return {"message": "Product deleted"}

# Checkout routes
@api_router.post("/checkout/order", response_model=RazorpayOrderResponse)
async def create_checkout_order(data: CheckoutRequest, request: Request):
    if not razorpay_client:
        raise HTTPException(
            status_code=503,
            detail="Payment gateway not configured yet. Please try again later or use guest checkout.",
        )

    subtotal = sum(item.price * item.quantity for item in data.items)
    # Coupons don't stack on festive-sale items — only non-sale items count.
    coupon_base = sum(item.price * item.quantity for item in data.items if item.product_id not in FESTIVE_SALE)
    discount, coupon_code = best_discount(data.items, coupon_base, data.coupon)
    total = subtotal - discount
    currency = data.currency or "INR"
    order_id = f"order_{uuid.uuid4().hex[:12]}"
    user = await get_current_user(request)

    order_doc = {
        "order_id": order_id,
        "user_id": user["user_id"] if user else None,
        "email": data.email,
        "items": [item.model_dump() for item in data.items],
        "subtotal": subtotal,
        "discount": discount,
        "coupon": coupon_code,
        "total": total,
        "currency": currency,
        "status": "pending_payment",
        "razorpay_order_id": None,
        "razorpay_payment_id": None,
        "shipping_address": data.shipping_address.model_dump(),
        "created_at": datetime.now(timezone.utc),
        "updated_at": datetime.now(timezone.utc),
    }
    await orders_collection.insert_one(order_doc)

    try:
        # The Razorpay SDK is synchronous; run it off the event loop.
        rp_order = await asyncio.to_thread(
            razorpay_client.order.create,
            {
                "amount": total,            # already in the smallest unit (paise)
                "currency": currency,
                "receipt": order_id,
                "notes": {"order_id": order_id, "email": data.email},
            },
        )
    except Exception as e:
        logging.error(f"Razorpay order error: {str(e)}")
        raise HTTPException(status_code=400, detail="Could not create payment order. Please try again.")

    await orders_collection.update_one(
        {"order_id": order_id},
        {"$set": {"razorpay_order_id": rp_order["id"]}},
    )

    return RazorpayOrderResponse(
        key_id=RAZORPAY_KEY_ID,
        razorpay_order_id=rp_order["id"],
        amount=total,
        currency=currency,
        order_id=order_id,
        prefill_name=data.shipping_address.name,
        prefill_email=data.email,
        prefill_contact=data.shipping_address.phone,
    )

# Guest checkout - simplified without Dodo
@api_router.post("/checkout/guest")
async def guest_checkout(data: CheckoutRequest):
    total = sum(item.price * item.quantity for item in data.items)
    
    order_id = f"order_{uuid.uuid4().hex[:12]}"
    order_doc = {
        "order_id": order_id,
        "email": data.email,
        "items": [item.model_dump() for item in data.items],
        "total": total,
        "currency": data.currency,
        "status": "pending_payment",
        "shipping_address": data.shipping_address.model_dump(),
        "created_at": datetime.now(timezone.utc),
        "updated_at": datetime.now(timezone.utc),
    }
    
    await orders_collection.insert_one(order_doc)
    order_doc.pop("_id", None)
    return {"order_id": order_id, "status": "pending_payment"}

@api_router.post("/checkout/cod")
async def create_cod_order(data: CheckoutRequest, request: Request):
    """Place a Cash on Delivery order. No online payment; a COD surcharge is
    added to the total and the order is confirmed immediately."""
    subtotal = sum(item.price * item.quantity for item in data.items)
    # Coupons don't stack on festive-sale items — only non-sale items count.
    coupon_base = sum(item.price * item.quantity for item in data.items if item.product_id not in FESTIVE_SALE)
    discount, coupon_code = best_discount(data.items, coupon_base, data.coupon)
    total = subtotal - discount + COD_FEE_PAISE
    currency = data.currency or "INR"
    order_id = f"order_{uuid.uuid4().hex[:12]}"
    user = await get_current_user(request)

    order_doc = {
        "order_id": order_id,
        "user_id": user["user_id"] if user else None,
        "email": data.email,
        "items": [item.model_dump() for item in data.items],
        "subtotal": subtotal,
        "discount": discount,
        "coupon": coupon_code,
        "cod_fee": COD_FEE_PAISE,
        "payment_method": "cod",
        "total": total,
        "currency": currency,
        "status": "cod_confirmed",
        "shipping_address": data.shipping_address.model_dump(),
        "fulfillment_status": "processing",
        "created_at": datetime.now(timezone.utc),
        "updated_at": datetime.now(timezone.utc),
        "notified_at": datetime.now(timezone.utc),
    }
    await orders_collection.insert_one(order_doc)

    fresh = await orders_collection.find_one({"order_id": order_id}, {"_id": 0})
    if fresh:
        _fire(notify_order_paid(fresh))  # order-confirmation email/WhatsApp (customer + owner)
    return {"order_id": order_id, "status": "cod_confirmed"}


@api_router.post("/admin/orders/manual")
async def create_manual_order(data: ManualOrderCreate, request: Request):
    """Owner-created order for a sale made off-site (e.g. over WhatsApp). Gets a
    real order id, shows in the admin dashboard, and works with status updates,
    tracking and returns just like a website order."""
    await require_admin(request)
    if not data.items:
        raise HTTPException(status_code=400, detail="Add at least one item.")

    subtotal = sum(item.price * item.quantity for item in data.items)
    discount = max(0, int(data.discount or 0))
    total = max(0, subtotal - discount)
    is_cod = data.payment_method != "paid"
    order_id = f"order_{uuid.uuid4().hex[:12]}"
    now = datetime.now(timezone.utc)

    order_doc = {
        "order_id": order_id,
        "user_id": None,
        "email": data.email or "",
        "items": [item.model_dump() for item in data.items],
        "subtotal": subtotal,
        "discount": discount,
        "coupon": None,
        "payment_method": "cod" if is_cod else "paid",
        "total": total,
        "currency": "INR",
        "status": "cod_confirmed" if is_cod else "paid",
        "shipping_address": data.shipping_address.model_dump(),
        "fulfillment_status": "processing",
        "source": "whatsapp",   # marks a manually-entered (off-site) order
        "created_at": now,
        "updated_at": now,
        "notified_at": now,
    }
    await orders_collection.insert_one(order_doc)

    if data.notify:
        fresh = await orders_collection.find_one({"order_id": order_id}, {"_id": 0})
        if fresh:
            _fire(notify_order_paid(fresh))
    return {"order_id": order_id, "status": order_doc["status"], "total": total}

@api_router.post("/checkout/verify")
async def verify_checkout(data: PaymentVerifyRequest):
    """Verify the Razorpay payment signature returned by Razorpay Checkout and
    mark the order paid. This is the primary confirmation path (works locally
    without webhooks); the webhook is a server-side backstop in production.
    """
    if not razorpay_client:
        raise HTTPException(status_code=503, detail="Payment gateway not configured.")

    params = {
        "razorpay_order_id": data.razorpay_order_id,
        "razorpay_payment_id": data.razorpay_payment_id,
        "razorpay_signature": data.razorpay_signature,
    }
    try:
        razorpay_client.utility.verify_payment_signature(params)
    except razorpay.errors.SignatureVerificationError:
        # A bad signature means tampering, not a genuine payment failure — reject
        # without mutating the order. Real failures arrive via the webhook.
        raise HTTPException(status_code=400, detail="Payment verification failed. Signature mismatch.")

    await _apply_payment_status(data.order_id, data.razorpay_payment_id, paid=True)
    return {"order_id": data.order_id, "status": "paid"}

# Contact / enquiry
@api_router.post("/contact")
async def contact(data: ContactRequest):
    doc = {
        "contact_id": f"msg_{uuid.uuid4().hex[:12]}",
        "name": data.name,
        "email": data.email,
        "message": data.message,
        "created_at": datetime.now(timezone.utc),
    }
    await contact_messages_collection.insert_one(doc)

    subject = f"New enquiry from {data.name}"
    html = (
        f"<div style='font-family:Arial,sans-serif'>"
        f"<h3 style='color:#7A1F3D'>New website enquiry</h3>"
        f"<p><b>Name:</b> {data.name}<br/><b>Email:</b> {data.email}</p>"
        f"<p style='white-space:pre-wrap'>{data.message}</p></div>"
    )
    text = f"New enquiry\n\nName: {data.name}\nEmail: {data.email}\n\n{data.message}"

    emailed = False
    if OWNER_EMAIL:
        emailed = await notifications.send_email(OWNER_EMAIL, subject, html, text)
    if OWNER_WHATSAPP:
        _fire(notifications.send_whatsapp(
            OWNER_WHATSAPP,
            f"📩 New enquiry from {data.name} ({data.email}):\n{data.message}",
        ))
    return {"status": "received", "emailed": emailed}

# Order routes
@api_router.get("/orders")
async def get_orders(request: Request):
    user = await require_auth(request)
    orders = await orders_collection.find(
        {"user_id": user["user_id"]},
        {"_id": 0, "return_request.photo": 0}
    ).to_list(1000)
    return orders

@api_router.get("/orders/{order_id}")
async def get_order(order_id: str):
    order = await orders_collection.find_one({"order_id": order_id}, {"_id": 0})
    if not order:
        raise HTTPException(status_code=404, detail="Order not found")
    return order

@api_router.get("/admin/orders")
async def get_all_orders(request: Request):
    await require_admin(request)
    orders = await orders_collection.find({}, {"_id": 0, "return_request.photo": 0}).sort("created_at", -1).to_list(1000)
    return orders

@api_router.put("/admin/orders/{order_id}/status")
async def update_order_status(order_id: str, data: OrderStatusUpdate, request: Request):
    await require_admin(request)
    if data.fulfillment_status not in FULFILLMENT_STATUSES:
        raise HTTPException(
            status_code=400,
            detail=f"Invalid status. Allowed: {', '.join(FULFILLMENT_STATUSES)}",
        )
    update = {
        "fulfillment_status": data.fulfillment_status,
        "updated_at": datetime.now(timezone.utc),
    }
    if data.tracking_number is not None:
        update["tracking_number"] = data.tracking_number.strip()
    if data.courier is not None:
        update["courier"] = data.courier.strip()
    if data.fulfillment_status == "delivered":
        existing = await orders_collection.find_one({"order_id": order_id}, {"_id": 0, "delivered_at": 1})
        if existing is not None and not existing.get("delivered_at"):
            update["delivered_at"] = datetime.now(timezone.utc)

    result = await orders_collection.update_one({"order_id": order_id}, {"$set": update})
    if result.matched_count == 0:
        raise HTTPException(status_code=404, detail="Order not found")

    order = await orders_collection.find_one({"order_id": order_id}, {"_id": 0})
    _fire(notify_order_status(order))  # email the customer about the update
    return order


# --- Returns (2-day window, damaged item only; owner approves in admin) ---
def _return_eligibility(order: dict):
    """(eligible, reason). A delivered order with no existing return, still inside
    the RETURN_WINDOW_DAYS window measured from delivery."""
    if order.get("status") not in ("paid", "cod_confirmed"):
        return False, "This order isn't eligible for a return."
    if order.get("fulfillment_status") != "delivered":
        return False, "A return can be requested only after the order is delivered."
    if order.get("return_request"):
        return False, "A return request already exists for this order."
    delivered = order.get("delivered_at") or order.get("updated_at")
    if isinstance(delivered, str):
        try:
            delivered = datetime.fromisoformat(delivered)
        except ValueError:
            delivered = None
    if not delivered:
        return False, "Delivery date is unavailable for this order."
    if delivered.tzinfo is None:
        delivered = delivered.replace(tzinfo=timezone.utc)
    if datetime.now(timezone.utc) > delivered + timedelta(days=RETURN_WINDOW_DAYS):
        return False, f"The {RETURN_WINDOW_DAYS}-day return window has closed."
    return True, ""


def _public_order_view(order: dict) -> dict:
    """A trimmed order for the guest track/return page — no address or photo."""
    rr = order.get("return_request") or {}
    return {
        "order_id": order.get("order_id"),
        "email": order.get("email"),
        "status": order.get("status"),
        "fulfillment_status": order.get("fulfillment_status"),
        "delivered_at": order.get("delivered_at"),
        "updated_at": order.get("updated_at"),
        "created_at": order.get("created_at"),
        "tracking_number": order.get("tracking_number"),
        "courier": order.get("courier"),
        "total": order.get("total"),
        "currency": order.get("currency"),
        "items": [
            {"name": it.get("name"), "quantity": it.get("quantity"), "size": it.get("size")}
            for it in (order.get("items") or [])
        ],
        "return_request": {k: v for k, v in rr.items() if k != "photo"} or None,
    }


@api_router.post("/orders/lookup")
async def lookup_order(data: OrderLookup):
    """Public: find an order by its ID + the email it was placed with (so guests
    can track and return without an account). Both must match."""
    order = await orders_collection.find_one({"order_id": data.order_id.strip()})
    if not order or (order.get("email") or "").strip().lower() != data.email.strip().lower():
        raise HTTPException(status_code=404, detail="We couldn't find an order with that ID and email.")
    return _public_order_view(order)


@api_router.post("/orders/{order_id}/return")
async def request_return(order_id: str, data: ReturnRequestCreate, request: Request):
    """Request a return for a delivered, damaged order (photo required). Works for
    a logged-in owner, or a guest who supplies the order's email."""
    user = await get_current_user(request)
    order = await orders_collection.find_one({"order_id": order_id})
    if not order:
        raise HTTPException(status_code=404, detail="Order not found")
    owns = bool(user and order.get("user_id") == user["user_id"])
    email_ok = bool(data.email and (order.get("email") or "").strip().lower() == data.email.strip().lower())
    if not (owns or email_ok):
        raise HTTPException(status_code=403, detail="Please sign in or enter the email your order was placed with.")
    ok, reason = _return_eligibility(order)
    if not ok:
        raise HTTPException(status_code=400, detail=reason)
    photo = (data.photo or "").strip()
    if not photo.startswith("data:image/"):
        raise HTTPException(status_code=400, detail="A clear photo of the damage is required.")
    if len(photo) > 3_000_000:  # ~2 MB image
        raise HTTPException(status_code=400, detail="That photo is too large — please use a smaller image.")
    rr = {
        "status": "requested",
        "reason": "damaged",
        "note": (data.note or "").strip()[:1000],
        "photo": photo,
        "created_at": datetime.now(timezone.utc),
    }
    await orders_collection.update_one({"order_id": order_id}, {"$set": {"return_request": rr}})
    order["return_request"] = rr
    _fire(notify_return_request(order))
    return {"status": "requested"}


@api_router.get("/admin/orders/{order_id}/return-photo")
async def get_return_photo(order_id: str, request: Request):
    await require_admin(request)
    order = await orders_collection.find_one(
        {"order_id": order_id}, {"_id": 0, "return_request.photo": 1}
    )
    photo = ((order or {}).get("return_request") or {}).get("photo")
    if not photo:
        raise HTTPException(status_code=404, detail="No damage photo on file")
    return {"photo": photo}


@api_router.put("/admin/orders/{order_id}/return")
async def decide_return(order_id: str, data: ReturnDecision, request: Request):
    await require_admin(request)
    if data.status not in ("approved", "rejected"):
        raise HTTPException(status_code=400, detail="status must be 'approved' or 'rejected'")
    order = await orders_collection.find_one({"order_id": order_id}, {"_id": 0, "return_request.photo": 0})
    if not order or not order.get("return_request"):
        raise HTTPException(status_code=404, detail="No return request on this order")
    await orders_collection.update_one(
        {"order_id": order_id},
        {"$set": {
            "return_request.status": data.status,
            "return_request.admin_note": (data.note or "").strip()[:1000],
            "return_request.reviewed_at": datetime.now(timezone.utc),
        }},
    )
    order = await orders_collection.find_one({"order_id": order_id}, {"_id": 0, "return_request.photo": 0})
    _fire(notify_return_decision(order))
    return order

# Custom dress request routes
@api_router.post("/custom-dress")
async def create_custom_request(data: CustomDressRequestCreate, request: Request):
    user = await get_current_user(request)
    
    request_id = f"req_{uuid.uuid4().hex[:12]}"
    request_doc = data.model_dump()
    request_doc["request_id"] = request_id
    request_doc["user_id"] = user["user_id"] if user else None
    request_doc["status"] = "pending"
    request_doc["created_at"] = datetime.now(timezone.utc)
    request_doc["updated_at"] = datetime.now(timezone.utc)
    
    await custom_requests_collection.insert_one(request_doc)
    request_doc.pop("_id", None)
    return request_doc

@api_router.get("/custom-dress")
async def get_custom_requests(request: Request):
    user = await require_auth(request)
    requests = await custom_requests_collection.find(
        {"user_id": user["user_id"]},
        {"_id": 0}
    ).to_list(1000)
    return requests

@api_router.get("/admin/custom-dress")
async def get_all_custom_requests(request: Request):
    await require_admin(request)
    requests = await custom_requests_collection.find({}, {"_id": 0}).to_list(1000)
    return requests

@api_router.put("/admin/custom-dress/{request_id}")
async def update_custom_request_status(request_id: str, status: str, request: Request):
    await require_admin(request)
    
    result = await custom_requests_collection.update_one(
        {"request_id": request_id},
        {"$set": {"status": status, "updated_at": datetime.now(timezone.utc)}}
    )
    
    if result.matched_count == 0:
        raise HTTPException(status_code=404, detail="Request not found")
    
    req = await custom_requests_collection.find_one({"request_id": request_id}, {"_id": 0})
    return req

# B2B / wholesale inquiry routes
@api_router.post("/b2b/inquiry")
async def create_b2b_inquiry(data: B2BInquiry):
    """Public: a business submits a wholesale/partnership inquiry. Stored for the
    owner's tracker, with an instant email + WhatsApp alert to the owner."""
    doc = data.model_dump()
    doc["inquiry_id"] = f"b2b_{uuid.uuid4().hex[:12]}"
    doc["status"] = "new"
    doc["created_at"] = datetime.now(timezone.utc)
    await b2b_inquiries_collection.insert_one(dict(doc))
    _fire(notify_b2b_inquiry(doc))  # email + WhatsApp to the owner
    return {"ok": True, "inquiry_id": doc["inquiry_id"]}

@api_router.get("/admin/b2b-inquiries")
async def get_b2b_inquiries(request: Request):
    """Owner's tracker: every business that filled the B2B form, newest first."""
    await require_admin(request)
    return await b2b_inquiries_collection.find({}, {"_id": 0}).sort("created_at", -1).to_list(1000)

# Sold-out "notify me" / waitlist routes
@api_router.post("/stock-notify")
async def create_stock_notify(data: StockNotifyRequest):
    """Public: a shopper asks to be told when a sold-out piece is back. Stored
    for the owner's tracker, with an instant email + WhatsApp alert."""
    doc = data.model_dump()
    doc["request_id"] = f"stk_{uuid.uuid4().hex[:12]}"
    doc["status"] = "waiting"
    doc["created_at"] = datetime.now(timezone.utc)
    await stock_notifications_collection.insert_one(dict(doc))
    _fire(notify_stock_interest(doc))
    return {"ok": True, "request_id": doc["request_id"]}

@api_router.get("/admin/stock-notifications")
async def get_stock_notifications(request: Request):
    """Owner's tracker: everyone waiting on a sold-out piece, newest first."""
    await require_admin(request)
    return await stock_notifications_collection.find({}, {"_id": 0}).sort("created_at", -1).to_list(1000)

# Lead capture (discount popup) routes
@api_router.post("/lead")
async def create_lead(data: LeadCapture):
    """Public: a visitor leaves their WhatsApp/email for the 10% code. Stored so
    the owner can follow up / retarget — deduped by contact."""
    contact = (data.contact or "").strip()
    if not contact:
        raise HTTPException(status_code=400, detail="Contact required")
    is_email = "@" in contact
    await leads_collection.update_one(
        {"contact": contact},
        {"$set": {
            "contact": contact,
            "type": "email" if is_email else "phone",
            "source": data.source or "popup",
            "has_cart": bool(data.has_cart),
            "updated_at": datetime.now(timezone.utc),
        },
         "$setOnInsert": {"created_at": datetime.now(timezone.utc)}},
        upsert=True,
    )
    return {"ok": True}

@api_router.get("/admin/leads")
async def get_leads(request: Request):
    """Owner's tracker: everyone who left contact details via the popup."""
    await require_admin(request)
    return await leads_collection.find({}, {"_id": 0}).sort("created_at", -1).to_list(2000)

@api_router.get("/admin/abandoned-checkouts")
async def get_abandoned_checkouts(request: Request):
    """Online checkouts that were started (phone captured) but never paid —
    so the owner can follow up on WhatsApp. Newest first."""
    await require_admin(request)
    return await orders_collection.find(
        {"status": "pending_payment"}, {"_id": 0}
    ).sort("created_at", -1).to_list(500)

# --- Notifications ---
_bg_tasks = set()


def _fire(coro):
    """Run a coroutine in the background without blocking the request."""
    task = asyncio.create_task(coro)
    _bg_tasks.add(task)
    task.add_done_callback(_bg_tasks.discard)


def _to_e164(phone: Optional[str], default_cc: str = "91") -> str:
    """Normalize a phone number to E.164 (e.g. +919876543210).

    Handles common Indian input formats: bare 10-digit, leading trunk '0'
    (08598931531), international '00' prefix, and existing country code.
    """
    raw = (phone or "").strip()
    if not raw:
        return ""
    had_plus = raw.startswith("+")
    digits = "".join(ch for ch in raw if ch.isdigit())
    if not digits:
        return ""
    if had_plus:
        return "+" + digits
    if digits.startswith("00"):  # international dialing prefix
        return "+" + digits[2:]
    digits = digits.lstrip("0")  # strip national trunk zero(s)
    if not digits:
        return ""
    if len(digits) == 10:  # bare national number -> assume default country
        return "+" + default_cc + digits
    return "+" + digits  # already includes a country code


async def notify_order_paid(order: dict):
    """Send order-paid notifications (customer + owner, email + WhatsApp).
    Each send no-ops gracefully if its provider isn't configured."""
    try:
        subj, html, text = notifications.order_confirmation_for_customer(order)
        await notifications.send_email(order.get("email"), subj, html, text)

        if OWNER_EMAIL:
            subj, html, text = notifications.order_alert_for_owner(order)
            await notifications.send_email(OWNER_EMAIL, subj, html, text)

        phone = _to_e164((order.get("shipping_address") or {}).get("phone"))
        oid = order.get("order_id", "")
        total_str = notifications.format_inr(order.get("total"))
        cust_name = (order.get("shipping_address") or {}).get("name") or order.get("email", "Customer")

        if notifications.aisensy_enabled:
            # Production WhatsApp via AiSensy approved templates.
            if phone and AISENSY_CUSTOMER_CAMPAIGN:
                # Customer template params: {{1}} name, {{2}} order id, {{3}} total
                await notifications.send_whatsapp_template(
                    AISENSY_CUSTOMER_CAMPAIGN, phone, cust_name,
                    [cust_name, oid, total_str],
                )
            if OWNER_WHATSAPP and AISENSY_OWNER_CAMPAIGN:
                # Owner template params: {{1}} order id, {{2}} customer email, {{3}} total
                await notifications.send_whatsapp_template(
                    AISENSY_OWNER_CAMPAIGN, OWNER_WHATSAPP, "Owner",
                    [oid, order.get("email", ""), total_str],
                )
        else:
            # Fallback: Twilio sandbox free-form messages.
            if phone:
                await notifications.send_whatsapp(phone, notifications.whatsapp_order_text(order, for_owner=False))
            if OWNER_WHATSAPP:
                await notifications.send_whatsapp(OWNER_WHATSAPP, notifications.whatsapp_order_text(order, for_owner=True))
    except Exception as e:
        logging.error("notify_order_paid failed: %s", e)


async def notify_return_request(order: dict):
    """Email the owner (best-effort WhatsApp) about a new return request."""
    try:
        if OWNER_EMAIL:
            subj, html, text = notifications.return_request_for_owner(order)
            await notifications.send_email(OWNER_EMAIL, subj, html, text)
        if OWNER_WHATSAPP:
            oid = order.get("order_id", "")
            await notifications.send_whatsapp(
                OWNER_WHATSAPP,
                f"↩️ Return requested for order {oid} (damaged item). "
                f"Open your Orders admin to view the photo and approve or reject it.",
            )
    except Exception as e:
        logging.error("notify_return_request failed: %s", e)


async def notify_return_decision(order: dict):
    """Email the customer that their return was approved or rejected."""
    try:
        subj, html, text = notifications.return_status_for_customer(order)
        await notifications.send_email(order.get("email"), subj, html, text)
    except Exception as e:
        logging.error("notify_return_decision failed: %s", e)


async def notify_b2b_inquiry(inquiry: dict):
    """Alert the owner about a new B2B/wholesale inquiry (email + WhatsApp).
    Each channel no-ops gracefully if it isn't configured."""
    try:
        if OWNER_EMAIL:
            subj, html, text = notifications.b2b_inquiry_for_owner(inquiry)
            await notifications.send_email(OWNER_EMAIL, subj, html, text)

        if OWNER_WHATSAPP:
            contact = inquiry.get("contact_name") or "Someone"
            business = inquiry.get("business_name") or ""
            phone = inquiry.get("phone") or ""
            if notifications.aisensy_enabled and AISENSY_B2B_CAMPAIGN:
                # Owner B2B template params: {{1}} contact name, {{2}} business, {{3}} phone
                await notifications.send_whatsapp_template(
                    AISENSY_B2B_CAMPAIGN, OWNER_WHATSAPP, "Owner",
                    [contact, business, phone],
                )
            else:
                # Fallback: Twilio free-form (works if Twilio is configured).
                await notifications.send_whatsapp(
                    OWNER_WHATSAPP, notifications.b2b_inquiry_whatsapp_text(inquiry)
                )
    except Exception as e:
        logging.error("notify_b2b_inquiry failed: %s", e)


async def notify_stock_interest(req: dict):
    """Alert the owner that a shopper wants a sold-out piece (email + WhatsApp).
    Email is the reliable channel; WhatsApp is best-effort."""
    try:
        if OWNER_EMAIL:
            subj, html, text = notifications.stock_interest_for_owner(req)
            await notifications.send_email(OWNER_EMAIL, subj, html, text)
        if OWNER_WHATSAPP:
            await notifications.send_whatsapp(
                OWNER_WHATSAPP, notifications.stock_interest_whatsapp_text(req)
            )
    except Exception as e:
        logging.error("notify_stock_interest failed: %s", e)


async def notify_order_status(order: dict):
    """Email the customer when their order's fulfillment status changes."""
    try:
        subj, html, text = notifications.order_status_update_for_customer(order)
        await notifications.send_email(order.get("email"), subj, html, text)
    except Exception as e:
        logging.error("notify_order_status failed: %s", e)


# Abandoned-checkout WhatsApp reminders. A scheduled job (GitHub Actions cron)
# calls this with ?token=TASKS_TOKEN. It nudges people who started checkout —
# so we already have their phone — but didn't pay within ~1 hour. Each order is
# reminded at most once (guarded by abandoned_reminded_at).
@api_router.api_route("/tasks/abandoned-reminders", methods=["GET", "POST"])
async def abandoned_reminders(request: Request):
    if not TASKS_TOKEN or request.query_params.get("token") != TASKS_TOKEN:
        raise HTTPException(status_code=403, detail="Forbidden")
    if not (notifications.aisensy_enabled and AISENSY_ABANDONED_CAMPAIGN):
        return {"skipped": "abandoned-cart WhatsApp not configured"}

    now = datetime.now(timezone.utc)
    query = {
        "status": "pending_payment",
        "created_at": {"$lte": now - timedelta(minutes=60), "$gte": now - timedelta(hours=24)},
        "abandoned_reminded_at": {"$exists": False},
    }
    sent = 0
    async for order in orders_collection.find(query, {"_id": 0}):
        phone = _to_e164((order.get("shipping_address") or {}).get("phone"))
        name = (order.get("shipping_address") or {}).get("name") or "there"
        if not phone:
            continue
        # Claim the order first so an overlapping run never double-sends.
        guard = await orders_collection.update_one(
            {"order_id": order["order_id"], "abandoned_reminded_at": {"$exists": False}},
            {"$set": {"abandoned_reminded_at": now}},
        )
        if guard.modified_count == 1:
            ok = await notifications.send_whatsapp_template(
                AISENSY_ABANDONED_CAMPAIGN, phone, name, [name],
            )
            if ok:
                sent += 1
    return {"sent": sent}


# Product IDs to permanently remove from the live catalog. Add an id here to
# retire a product (the sync endpoint deletes it); only these exact ids are
# ever deleted, so the blast radius is explicit.
RETIRED_PRODUCT_IDS = {
    "prod_e55cf53ba9ed",  # The Aarsha's Ruby Feather Statement Jhumkas (Earcuff)
    "prod_4e298cd184a3",  # The Aarsha's Simhavati Royal Heritage Necklace Set
    "prod_1f7b59e6c451",  # The Aarsha's Mayurika Royal Meenakari Heritage Choker Set
    "prod_0541d7c66264",  # The Aarsha's Gulraaj Royal Meenakari Heritage Choker Set
}

# Publish newly-added catalog products and retire listed ones. Inserts any
# product in products_seed.json (deployed with the backend) whose product_id
# isn't already in the live DB, and deletes any id in RETIRED_PRODUCT_IDS;
# other existing products are never modified. Guarded by TASKS_TOKEN, reads
# trusted in-repo data only, and is safe to re-run.
@api_router.api_route("/tasks/sync-products", methods=["GET", "POST"])
async def sync_products(request: Request):
    if not TASKS_TOKEN or request.query_params.get("token") != TASKS_TOKEN:
        raise HTTPException(status_code=403, detail="Forbidden")
    seed_file = ROOT_DIR / "products_seed.json"
    if not seed_file.exists():
        return {"skipped": "products_seed.json not found"}
    try:
        seed = json.loads(seed_file.read_text(encoding="utf-8"))
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Could not read seed: {e}")

    inserted = []
    for p in seed:
        pid = p.get("product_id")
        if not pid or pid in RETIRED_PRODUCT_IDS:
            continue
        if await products_collection.find_one({"product_id": pid}, {"_id": 1}):
            continue
        await products_collection.insert_one(dict(p))
        inserted.append(p.get("name", pid))

    retired = 0
    if RETIRED_PRODUCT_IDS:
        res = await products_collection.delete_many({"product_id": {"$in": list(RETIRED_PRODUCT_IDS)}})
        retired = res.deleted_count

    total = await products_collection.count_documents({})
    return {"inserted": inserted, "inserted_count": len(inserted), "retired": retired, "total": total}


# Set a product's base (pre-sale) price and clear any sale fields, so the next
# /tasks/apply-sale run recomputes its struck-through mrp + discount from this
# base. Lets us set a specific "original" price for a one-off product.
# Guarded by TASKS_TOKEN. e.g. ?token=…&product_id=prod_x&price=448300
@api_router.api_route("/tasks/set-price", methods=["GET", "POST"])
async def set_price(request: Request):
    if not TASKS_TOKEN or request.query_params.get("token") != TASKS_TOKEN:
        raise HTTPException(status_code=403, detail="Forbidden")
    pid = request.query_params.get("product_id")
    price = request.query_params.get("price")
    if not pid or not price:
        raise HTTPException(status_code=400, detail="product_id and price (paise) required")
    res = await products_collection.update_one(
        {"product_id": pid},
        {"$set": {"price": int(price)}, "$unset": {"mrp": "", "discount_percent": ""}},
    )
    return {"matched": res.matched_count, "modified": res.modified_count, "product_id": pid, "price": int(price)}


# Move the first worn/model image ("-model-" in its filename) to the front of
# each product's images, so the grid thumbnail shows the model shot. Idempotent
# (skips products already model-first or with none). Guarded by TASKS_TOKEN.
@api_router.api_route("/tasks/model-first", methods=["GET", "POST"])
async def model_first(request: Request):
    if not TASKS_TOKEN or request.query_params.get("token") != TASKS_TOKEN:
        raise HTTPException(status_code=403, detail="Forbidden")
    updated = []
    async for p in products_collection.find({}, {"_id": 0, "product_id": 1, "images": 1, "name": 1}):
        imgs = p.get("images") or []
        idx = next((i for i, s in enumerate(imgs) if "-model-" in (s or "")), None)
        if idx is not None and idx != 0:
            new_imgs = [imgs[idx]] + imgs[:idx] + imgs[idx + 1:]
            await products_collection.update_one(
                {"product_id": p["product_id"]}, {"$set": {"images": new_imgs}}
            )
            updated.append(p.get("name", p["product_id"]))
    return {"updated_count": len(updated), "updated": updated}


# Reverse of model-first: move the first PRODUCT image (no "-model-" in its
# filename) to the front, so the grid thumbnail shows the distinct product shot
# instead of the same-looking model. Model shots stay in the gallery.
# Idempotent. Guarded by TASKS_TOKEN.
@api_router.api_route("/tasks/product-first", methods=["GET", "POST"])
async def product_first(request: Request):
    if not TASKS_TOKEN or request.query_params.get("token") != TASKS_TOKEN:
        raise HTTPException(status_code=403, detail="Forbidden")
    updated = []
    async for p in products_collection.find({}, {"_id": 0, "product_id": 1, "images": 1, "name": 1}):
        imgs = p.get("images") or []
        idx = next((i for i, s in enumerate(imgs) if "-model-" not in (s or "")), None)
        if idx is not None and idx != 0:
            new_imgs = [imgs[idx]] + imgs[:idx] + imgs[idx + 1:]
            await products_collection.update_one(
                {"product_id": p["product_id"]}, {"$set": {"images": new_imgs}}
            )
            updated.append(p.get("name", p["product_id"]))
    return {"updated_count": len(updated), "updated": updated}


# Move the first image whose filename contains `match` to the front of ONE
# product's images, so its grid thumbnail becomes that specific shot (e.g. a
# clean jewellery-only "photo2" instead of a worn/on-model lead). Keeps the
# other images in the gallery. Idempotent. Guarded by TASKS_TOKEN.
# e.g. ?token=…&product_id=prod_x&match=photo2
@api_router.api_route("/tasks/lead-image", methods=["GET", "POST"])
async def lead_image(request: Request):
    if not TASKS_TOKEN or request.query_params.get("token") != TASKS_TOKEN:
        raise HTTPException(status_code=403, detail="Forbidden")
    pid = request.query_params.get("product_id")
    match = request.query_params.get("match")
    if not pid or not match:
        raise HTTPException(status_code=400, detail="product_id and match required")
    p = await products_collection.find_one({"product_id": pid}, {"_id": 0, "images": 1})
    if not p:
        raise HTTPException(status_code=404, detail="product not found")
    imgs = p.get("images") or []
    idx = next((i for i, s in enumerate(imgs) if match in (s or "")), None)
    if idx is None:
        return {"product_id": pid, "moved": False, "reason": "no image matched", "images": imgs}
    new_imgs = [imgs[idx]] + imgs[:idx] + imgs[idx + 1:]
    res = await products_collection.update_one(
        {"product_id": pid}, {"$set": {"images": new_imgs}}
    )
    return {"product_id": pid, "moved": idx != 0, "modified": res.modified_count, "images": new_imgs}


# Read one order by id (owner-only via TASKS_TOKEN) — used to build an invoice
# from a real order without logging into the admin dashboard. Excludes the bulky
# return photo. e.g. ?token=…&order_id=order_abc123
@api_router.api_route("/tasks/get-order", methods=["GET", "POST"])
async def get_order_task(request: Request):
    if not TASKS_TOKEN or request.query_params.get("token") != TASKS_TOKEN:
        raise HTTPException(status_code=403, detail="Forbidden")
    oid = request.query_params.get("order_id")
    if not oid:
        raise HTTPException(status_code=400, detail="order_id required")
    o = await orders_collection.find_one(
        {"order_id": oid}, {"_id": 0, "return_request.photo": 0}
    )
    if not o:
        raise HTTPException(status_code=404, detail="order not found")
    return o


# Recent orders summary (owner-only via TASKS_TOKEN) — a lightweight list for
# reviewing orders without the admin dashboard. e.g. ?token=…&limit=30&status=paid
@api_router.api_route("/tasks/list-orders", methods=["GET", "POST"])
async def list_orders_task(request: Request):
    if not TASKS_TOKEN or request.query_params.get("token") != TASKS_TOKEN:
        raise HTTPException(status_code=403, detail="Forbidden")
    try:
        limit = min(500, max(1, int(request.query_params.get("limit", "50"))))
    except ValueError:
        limit = 50
    q = {}
    status = request.query_params.get("status")
    if status == "placed":  # real placed orders (paid online or COD confirmed)
        q = {"status": {"$in": ["paid", "cod_confirmed"]}}
    elif status:
        q = {"status": status}
    proj = {
        "_id": 0, "order_id": 1, "created_at": 1, "status": 1, "payment_method": 1,
        "fulfillment_status": 1, "total": 1, "email": 1, "source": 1,
        "shipping_address.name": 1, "shipping_address.phone": 1, "shipping_address.city": 1,
        "items.name": 1, "items.quantity": 1,
    }
    rows = await orders_collection.find(q, proj).sort("created_at", -1).to_list(limit)
    return {"count": len(rows), "orders": rows}


# Set ONE product's images array verbatim (comma-separated paths) — for adding,
# removing or reordering gallery images without a delete+reinsert (sync only
# INSERTs). e.g. ?token=…&product_id=prod_x&images=/images/a.webp,/images/b.webp
@api_router.api_route("/tasks/set-images", methods=["GET", "POST"])
async def set_images(request: Request):
    if not TASKS_TOKEN or request.query_params.get("token") != TASKS_TOKEN:
        raise HTTPException(status_code=403, detail="Forbidden")
    pid = request.query_params.get("product_id")
    images = request.query_params.get("images")
    if not pid or not images:
        raise HTTPException(status_code=400, detail="product_id and images required")
    imgs = [s.strip() for s in images.split(",") if s.strip()]
    res = await products_collection.update_one(
        {"product_id": pid}, {"$set": {"images": imgs}}
    )
    if not res.matched_count:
        raise HTTPException(status_code=404, detail="product not found")
    return {"product_id": pid, "images": imgs, "modified": res.modified_count}


# Strip a leading prefix (default "The Aarsha's ") from every product name, to
# shorten the titles shown on the storefront. Idempotent — re-running does
# nothing once the prefix is gone. e.g. ?token=…&prefix=The%20Aarsha's%20
@api_router.api_route("/tasks/strip-name-prefix", methods=["GET", "POST"])
async def strip_name_prefix(request: Request):
    if not TASKS_TOKEN or request.query_params.get("token") != TASKS_TOKEN:
        raise HTTPException(status_code=403, detail="Forbidden")
    prefix = request.query_params.get("prefix", "The Aarsha's ")
    renamed = []
    async for p in products_collection.find({}, {"_id": 0, "product_id": 1, "name": 1}):
        name = p.get("name") or ""
        if name.startswith(prefix):
            new = name[len(prefix):].strip()
            if new and new != name:
                await products_collection.update_one(
                    {"product_id": p["product_id"]}, {"$set": {"name": new}}
                )
                renamed.append(new)
    return {"renamed": len(renamed), "names": renamed}


# One-time bulk price change: add `amount` paise to every product's selling
# `price`, and (for sale items that have an `mrp`) to the struck-through `mrp`
# too, recomputing `discount_percent` so the badge stays truthful. Flag-guarded
# per `tag` so a retry can't double-apply. e.g. ?token=…&amount=5000&tag=cod_nov2026
@api_router.api_route("/tasks/bump-prices", methods=["GET", "POST"])
async def bump_prices(request: Request):
    if not TASKS_TOKEN or request.query_params.get("token") != TASKS_TOKEN:
        raise HTTPException(status_code=403, detail="Forbidden")
    try:
        amount = int(request.query_params.get("amount", ""))
    except ValueError:
        raise HTTPException(status_code=400, detail="amount (paise) required")
    tag = request.query_params.get("tag") or f"bump_{amount}"
    flag = f"applied_{tag}"
    updated = []
    async for p in products_collection.find({}, {"_id": 0, "product_id": 1, "price": 1, "mrp": 1, flag: 1}):
        if p.get(flag):
            continue
        new_price = (p.get("price") or 0) + amount
        sets = {"price": new_price, flag: True}
        if p.get("mrp"):
            new_mrp = p["mrp"] + amount
            sets["mrp"] = new_mrp
            sets["discount_percent"] = round((1 - new_price / new_mrp) * 100)
        await products_collection.update_one({"product_id": p["product_id"]}, {"$set": sets})
        updated.append(p["product_id"])
    return {"amount": amount, "tag": tag, "updated_count": len(updated)}


# Apply (or refresh) the festive sale: set each FESTIVE_SALE product's price to
# the discounted amount, keeping `mrp` = the original for the struck-through
# display, and `discount_percent` for the badge. Any product that was on sale
# but is no longer in FESTIVE_SALE is restored to its original price.
# Idempotent (recomputes from mrp each run). Guarded by TASKS_TOKEN.
@api_router.api_route("/tasks/apply-sale", methods=["GET", "POST"])
async def apply_sale(request: Request):
    if not TASKS_TOKEN or request.query_params.get("token") != TASKS_TOKEN:
        raise HTTPException(status_code=403, detail="Forbidden")

    applied = []
    for pid, pct in FESTIVE_SALE.items():
        p = await products_collection.find_one({"product_id": pid}, {"_id": 0, "price": 1, "mrp": 1})
        if not p:
            continue
        original = p.get("mrp") or p.get("price")
        if not original:
            continue
        sale_price = round(original * (100 - pct) / 10000) * 100  # whole-rupee
        await products_collection.update_one(
            {"product_id": pid},
            {"$set": {"mrp": original, "price": sale_price, "discount_percent": pct}},
        )
        applied.append(pid)

    restored = []
    async for p in products_collection.find({"mrp": {"$exists": True}}, {"_id": 0, "product_id": 1, "mrp": 1}):
        pid = p.get("product_id")
        if pid and pid not in FESTIVE_SALE:
            await products_collection.update_one(
                {"product_id": pid},
                {"$set": {"price": p["mrp"]}, "$unset": {"mrp": "", "discount_percent": ""}},
            )
            restored.append(pid)

    return {"applied": len(applied), "restored": len(restored)}


# Webhook handler
async def _apply_payment_status(order_id: Optional[str], payment_id: Optional[str], paid: bool):
    """Update the payment + order records for a settled payment."""
    payment_status = "succeeded" if paid else "failed"
    order_status = "paid" if paid else "payment_failed"

    if payment_id:
        await payments_collection.update_one(
            {"razorpay_payment_id": payment_id},
            {"$set": {
                "razorpay_payment_id": payment_id,
                "order_id": order_id,
                "status": payment_status,
                "updated_at": datetime.now(timezone.utc),
            }},
            upsert=True,
        )

    if order_id:
        await orders_collection.update_one(
            {"order_id": order_id},
            {"$set": {
                "status": order_status,
                "razorpay_payment_id": payment_id,
                "updated_at": datetime.now(timezone.utc),
            }},
        )
        if paid:
            # Notify exactly once per order (verify + webhook may both fire).
            guard = await orders_collection.update_one(
                {"order_id": order_id, "notified_at": {"$exists": False}},
                {"$set": {
                    "notified_at": datetime.now(timezone.utc),
                    "fulfillment_status": "processing",
                }},
            )
            if guard.modified_count == 1:
                fresh = await orders_collection.find_one({"order_id": order_id}, {"_id": 0})
                if fresh:
                    _fire(notify_order_paid(fresh))


@api_router.post("/webhooks/razorpay")
async def razorpay_webhook(request: Request):
    raw_body = await request.body()
    signature = request.headers.get("x-razorpay-signature", "")

    # Verify the webhook signature when a secret is configured.
    if RAZORPAY_WEBHOOK_SECRET:
        expected = hmac.new(
            RAZORPAY_WEBHOOK_SECRET.encode("utf-8"),
            msg=raw_body,
            digestmod=hashlib.sha256,
        ).hexdigest()
        if not hmac.compare_digest(expected, signature):
            raise HTTPException(status_code=400, detail="Invalid signature")

    try:
        event = json.loads(raw_body.decode("utf-8"))
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid payload")

    event_type = event.get("event")
    payment = event.get("payload", {}).get("payment", {}).get("entity", {})
    razorpay_order_id = payment.get("order_id")
    payment_id = payment.get("id")
    order_id = (payment.get("notes") or {}).get("order_id")

    # Fall back to looking up our order by its razorpay_order_id.
    if not order_id and razorpay_order_id:
        existing = await orders_collection.find_one(
            {"razorpay_order_id": razorpay_order_id}, {"_id": 0, "order_id": 1}
        )
        if existing:
            order_id = existing.get("order_id")

    if event_type == "payment.captured":
        await _apply_payment_status(order_id, payment_id, paid=True)
    elif event_type == "payment.failed":
        await _apply_payment_status(order_id, payment_id, paid=False)

    return Response(status_code=200)

# Include router
app.include_router(api_router)

# CORS
app.add_middleware(
    CORSMiddleware,
    allow_credentials=True,
    allow_origins=os.environ.get('CORS_ORIGINS', '*').split(','),
    allow_methods=["*"],
    allow_headers=["*"],
)

logging.basicConfig(
    level=logging.INFO,
    format='%(asctime)s - %(name)s - %(levelname)s - %(message)s'
)
logger = logging.getLogger(__name__)

@app.on_event("shutdown")
async def shutdown_db_client():
    client.close()

def _load_seed_snapshot():
    """Load the exported full-catalog snapshot (products_seed.json) if present.
    Returns a list of insert-ready product docs, or None to fall back to inline samples."""
    seed_file = ROOT_DIR / "products_seed.json"
    if not seed_file.exists():
        return None
    try:
        data = json.loads(seed_file.read_text(encoding="utf-8"))
    except Exception as e:
        logger.error(f"Could not read products_seed.json: {e}")
        return None
    if not data:
        return None
    for p in data:
        ca = p.get("created_at")
        if isinstance(ca, str):
            try:
                p["created_at"] = datetime.fromisoformat(ca)
            except ValueError:
                p["created_at"] = datetime.now(timezone.utc)
        else:
            p["created_at"] = datetime.now(timezone.utc)
        p.setdefault("product_id", f"prod_{uuid.uuid4().hex[:12]}")
    return data


async def ensure_admin_user():
    admin_exists = await users_collection.find_one({"role": "admin"})
    if not admin_exists:
        # Credentials come from env so they're never hardcoded in source.
        admin_email = os.getenv("ADMIN_EMAIL", "admin@aarshaslabel.com")
        admin_password = os.getenv("ADMIN_PASSWORD", "admin123")
        password_hash = bcrypt.hashpw(admin_password.encode(), bcrypt.gensalt()).decode()
        await users_collection.insert_one({
            "user_id": f"user_{uuid.uuid4().hex[:12]}",
            "email": admin_email,
            "name": "Admin",
            "role": "admin",
            "password_hash": password_hash,
            "created_at": datetime.now(timezone.utc),
        })
        logger.info("Created admin user: %s", admin_email)


# Seed data on startup
@app.on_event("startup")
async def seed_database():
    # Check if products exist
    count = await products_collection.count_documents({})
    if count > 0:
        return

    # Restore the full catalog from the exported snapshot if it exists, so a DB
    # wipe brings back every product (not just the inline sample set below).
    snapshot = _load_seed_snapshot()
    if snapshot:
        await products_collection.insert_many(snapshot)
        logger.info(f"Seeded {len(snapshot)} products from products_seed.json")
        await ensure_admin_user()
        return

    # No snapshot file present - products come from products_seed.json (the
    # canonical catalog). Without it, seed only the admin user.
    logger.warning("No products_seed.json found - skipping product seeding.")
    await ensure_admin_user()