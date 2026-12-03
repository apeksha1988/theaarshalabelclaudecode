// Maps a courier name + AWB/tracking number to a live tracking URL on the
// courier's own site. Where a courier supports a prefill query the AWB is
// embedded so the parcel's status opens directly; otherwise we link to the
// courier's tracking landing page and the customer pastes the number shown.
const COURIERS = [
  { match: ['delhivery'], name: 'Delhivery', url: (awb) => `https://www.delhivery.com/track/package/${encodeURIComponent(awb)}` },
  { match: ['shiprocket'], name: 'Shiprocket', url: (awb) => `https://shiprocket.co/tracking/${encodeURIComponent(awb)}` },
  { match: ['ecom'], name: 'Ecom Express', url: (awb) => `https://ecomexpress.in/tracking/?awb_field=${encodeURIComponent(awb)}` },
  { match: ['xpressbees', 'xpress bees'], name: 'Xpressbees', url: (awb) => `https://www.xpressbees.com/track?isawb=yes&trackid=${encodeURIComponent(awb)}` },
  { match: ['shadowfax'], name: 'Shadowfax', url: (awb) => `https://track.shadowfax.in/#/?trackingId=${encodeURIComponent(awb)}` },
  { match: ['bluedart', 'blue dart'], name: 'Blue Dart', url: () => 'https://www.bluedart.com/tracking' },
  { match: ['dtdc'], name: 'DTDC', url: () => 'https://www.dtdc.in/tracking.asp' },
  { match: ['india post', 'speed post', 'indiapost', 'speedpost'], name: 'India Post', url: () => 'https://www.indiapost.gov.in/_layouts/15/DOP.Portal.Tracking/TrackConsignment.aspx' },
];

// Returns a tracking URL string, or null when the courier isn't recognised
// (in that case the page still shows the courier name + number as plain text).
export function courierTrackingUrl(courier, awb) {
  if (!awb) return null;
  const c = (courier || '').toLowerCase().trim();
  const hit = COURIERS.find((x) => x.match.some((m) => c.includes(m)));
  return hit ? hit.url(String(awb).trim()) : null;
}
