/**
 * Geo helpers: haversine distance and district-level centroid fallback across India.
 * District centroids are approximate headquarters coordinates used only when a profile
 * does not store exact latitude/longitude.
 */

const EARTH_RADIUS_KM = 6371.0088;

export interface LatLng {
  lat: number;
  lng: number;
}

const toRad = (d: number) => (d * Math.PI) / 180;

export function haversineKm(a: LatLng, b: LatLng): number {
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function isValidLatLng(lat: unknown, lng: unknown): boolean {
  return (
    typeof lat === 'number' && typeof lng === 'number' &&
    Number.isFinite(lat) && Number.isFinite(lng) &&
    lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180
  );
}

export function normaliseKey(s: string): string {
  return String(s ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function cleanPlaceToken(s: string): string {
  return normaliseKey(s)
    .replace(/[.,()]/g, ' ')
    .replace(/\b(district|dist|dt|city|rural|urban)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const dp: number[] = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j];
      if (a[i - 1] === b[j - 1]) dp[j] = prev;
      else dp[j] = 1 + Math.min(prev, dp[j], dp[j - 1]);
      prev = tmp;
    }
  }
  return dp[b.length];
}

// State-level fallback centroids (used only when state resolves to a known Indian state/UT and district is non-empty).
export const STATE_CENTROIDS: Record<string, LatLng> = {
  'andaman and nicobar islands': { lat: 11.7401, lng: 92.6586 },
  'andhra pradesh': { lat: 15.9129, lng: 79.74 },
  'arunachal pradesh': { lat: 28.218, lng: 94.7278 },
  assam: { lat: 26.2006, lng: 92.9376 },
  bihar: { lat: 25.0961, lng: 85.3131 },
  chandigarh: { lat: 30.7333, lng: 76.7794 },
  chhattisgarh: { lat: 21.2787, lng: 81.8661 },
  'dadra and nagar haveli and daman and diu': { lat: 20.1809, lng: 73.0169 },
  delhi: { lat: 28.6139, lng: 77.209 },
  goa: { lat: 15.2993, lng: 74.124 },
  gujarat: { lat: 22.2587, lng: 71.1924 },
  haryana: { lat: 29.0588, lng: 76.0856 },
  'himachal pradesh': { lat: 31.1048, lng: 77.1734 },
  'jammu and kashmir': { lat: 33.7782, lng: 76.5762 },
  jharkhand: { lat: 23.6102, lng: 85.2799 },
  karnataka: { lat: 15.3173, lng: 75.7139 },
  kerala: { lat: 10.8505, lng: 76.2711 },
  ladakh: { lat: 34.1526, lng: 77.5771 },
  lakshadweep: { lat: 10.5667, lng: 72.6417 },
  'madhya pradesh': { lat: 22.9734, lng: 78.6569 },
  maharashtra: { lat: 19.7515, lng: 75.7139 },
  manipur: { lat: 24.6637, lng: 93.9063 },
  meghalaya: { lat: 25.467, lng: 91.3662 },
  mizoram: { lat: 23.1645, lng: 92.9376 },
  nagaland: { lat: 26.1584, lng: 94.5624 },
  odisha: { lat: 20.9517, lng: 85.0985 },
  puducherry: { lat: 11.9416, lng: 79.8083 },
  punjab: { lat: 31.1471, lng: 75.3412 },
  rajasthan: { lat: 27.0238, lng: 74.2179 },
  sikkim: { lat: 27.533, lng: 88.5122 },
  'tamil nadu': { lat: 11.1271, lng: 78.6569 },
  telangana: { lat: 18.1124, lng: 79.0193 },
  tripura: { lat: 23.9408, lng: 91.9882 },
  'uttar pradesh': { lat: 26.8467, lng: 80.9462 },
  uttarakhand: { lat: 30.0668, lng: 79.0193 },
  'west bengal': { lat: 22.9868, lng: 87.855 },
};

const STATE_ALIASES: Record<string, string> = {
  an: 'andaman and nicobar islands',
  andaman: 'andaman and nicobar islands',
  'andaman and nicobar': 'andaman and nicobar islands',
  ap: 'andhra pradesh',
  andhrapradesh: 'andhra pradesh',
  'andra pradesh': 'andhra pradesh',
  cg: 'chhattisgarh',
  chattisgarh: 'chhattisgarh',
  chhatisgarh: 'chhattisgarh',
  chattisgadh: 'chhattisgarh',
  daman: 'dadra and nagar haveli and daman and diu',
  diu: 'dadra and nagar haveli and daman and diu',
  'daman and diu': 'dadra and nagar haveli and daman and diu',
  'dadra and nagar haveli': 'dadra and nagar haveli and daman and diu',
  dl: 'delhi',
  dehli: 'delhi',
  'new delhi': 'delhi',
  'nct of delhi': 'delhi',
  'delhi ncr': 'delhi',
  gj: 'gujarat',
  gujrat: 'gujarat',
  hr: 'haryana',
  hp: 'himachal pradesh',
  jk: 'jammu and kashmir',
  'j&k': 'jammu and kashmir',
  'jammu & kashmir': 'jammu and kashmir',
  jh: 'jharkhand',
  jarkhand: 'jharkhand',
  ka: 'karnataka',
  kar: 'karnataka',
  karanataka: 'karnataka',
  karnatka: 'karnataka',
  kl: 'kerala',
  mp: 'madhya pradesh',
  madhyapradesh: 'madhya pradesh',
  mh: 'maharashtra',
  maharastra: 'maharashtra',
  maharasthra: 'maharashtra',
  orissa: 'odisha',
  od: 'odisha',
  pondicherry: 'puducherry',
  pondichery: 'puducherry',
  py: 'puducherry',
  pb: 'punjab',
  rj: 'rajasthan',
  tn: 'tamil nadu',
  tamilnadu: 'tamil nadu',
  tamilnad: 'tamil nadu',
  ts: 'telangana',
  tg: 'telangana',
  telengana: 'telangana',
  up: 'uttar pradesh',
  uttarpradesh: 'uttar pradesh',
  utterpradesh: 'uttar pradesh',
  uk: 'uttarakhand',
  uttrakhand: 'uttarakhand',
  uttranchal: 'uttarakhand',
  uttaranchal: 'uttarakhand',
  wb: 'west bengal',
  westbengal: 'west bengal',
};

const DISTRICT_ALIASES: Record<string, string> = {
  banglore: 'bangalore',
  bangaluru: 'bangalore',
  bengaluru: 'bangalore',
  blore: 'bangalore',
  blr: 'bangalore',
  bengalooru: 'bangalore',
  'bengaluru urban': 'bangalore',
  'bangalore urban': 'bangalore',
  'bangalore rural': 'bangalore',
  'bengaluru rural': 'bangalore',
  mysore: 'mysuru',
  mangalore: 'mangaluru',
  'dakshina kannada': 'mangaluru',
  belgaum: 'belagavi',
  hubli: 'dharwad',
  hubballi: 'dharwad',
  'hubli dharwad': 'dharwad',
  gulbarga: 'kalaburagi',
  shimoga: 'shivamogga',
  tumkur: 'tumakuru',
  bellary: 'ballari',
  bijapur: 'vijayapura',
  karwar: 'uttara kannada',
  coorg: 'kodagu',
  madikeri: 'kodagu',
  chikmagalur: 'chikkamagaluru',
  chickmagalur: 'chikkamagaluru',
  chikballapur: 'chikkaballapur',
  bombay: 'mumbai',
  'mumbai suburban': 'mumbai',
  poona: 'pune',
  aurangabad: 'chhatrapati sambhajinagar',
  sambhajinagar: 'chhatrapati sambhajinagar',
  osmanabad: 'dharashiv',
  ahmednagar: 'ahilyanagar',
  madras: 'chennai',
  trichy: 'tiruchirappalli',
  tiruchy: 'tiruchirappalli',
  tuticorin: 'thoothukudi',
  pondicherry: 'puducherry',
  calcutta: 'kolkata',
  baroda: 'vadodara',
  ahmadabad: 'ahmedabad',
  benares: 'varanasi',
  banaras: 'varanasi',
  allahabad: 'prayagraj',
  cawnpore: 'kanpur',
  gurgaon: 'gurugram',
  cochin: 'kochi',
  ernakulam: 'kochi',
  trivandrum: 'thiruvananthapuram',
  calicut: 'kozhikode',
  trichur: 'thrissur',
  vizag: 'visakhapatnam',
  waltair: 'visakhapatnam',
  gauhati: 'guwahati',
  kamrup: 'guwahati',
  secunderabad: 'hyderabad',
  secundrabad: 'hyderabad',
};

// Approximate district centroids ("state|district"). Indicative only.
export const DISTRICT_CENTROIDS: Record<string, LatLng> = {
  // Andhra Pradesh
  'andhra pradesh|visakhapatnam': { lat: 17.6868, lng: 83.2185 },
  'andhra pradesh|vijayawada': { lat: 16.5062, lng: 80.648 },
  'andhra pradesh|krishna': { lat: 16.61, lng: 80.7214 },
  'andhra pradesh|guntur': { lat: 16.3067, lng: 80.4365 },
  'andhra pradesh|tirupati': { lat: 13.6288, lng: 79.4192 },
  'andhra pradesh|kurnool': { lat: 15.8281, lng: 78.0373 },
  'andhra pradesh|nellore': { lat: 14.4426, lng: 79.9865 },
  'andhra pradesh|anantapur': { lat: 14.6819, lng: 77.6006 },
  'andhra pradesh|rajahmundry': { lat: 17.0005, lng: 81.804 },
  'andhra pradesh|east godavari': { lat: 17.0005, lng: 81.804 },
  'andhra pradesh|chittoor': { lat: 13.2172, lng: 79.1003 },

  // Assam
  'assam|guwahati': { lat: 26.1445, lng: 91.7362 },
  'assam|dibrugarh': { lat: 27.4728, lng: 94.912 },
  'assam|silchar': { lat: 24.8333, lng: 92.7789 },
  'assam|jorhat': { lat: 26.7509, lng: 94.2037 },
  'assam|nagaon': { lat: 26.3464, lng: 92.684 },

  // Bihar
  'bihar|patna': { lat: 25.5941, lng: 85.1376 },
  'bihar|gaya': { lat: 24.7914, lng: 85.0002 },
  'bihar|muzaffarpur': { lat: 26.1197, lng: 85.391 },
  'bihar|bhagalpur': { lat: 25.2425, lng: 86.9842 },
  'bihar|darbhanga': { lat: 26.1542, lng: 85.8918 },
  'bihar|purnia': { lat: 25.7771, lng: 87.4753 },

  // Chandigarh & Chhattisgarh
  'chandigarh|chandigarh': { lat: 30.7333, lng: 76.7794 },
  'chhattisgarh|raipur': { lat: 21.2514, lng: 81.6296 },
  'chhattisgarh|bilaspur': { lat: 22.0797, lng: 82.1409 },
  'chhattisgarh|durg': { lat: 21.1904, lng: 81.2849 },
  'chhattisgarh|bhilai': { lat: 21.1938, lng: 81.3509 },

  // Delhi
  'delhi|north west delhi': { lat: 28.7225, lng: 77.1617 },
  'delhi|new delhi': { lat: 28.6139, lng: 77.209 },
  'delhi|delhi': { lat: 28.6139, lng: 77.209 },
  'delhi|south delhi': { lat: 28.5245, lng: 77.2066 },
  'delhi|west delhi': { lat: 28.6663, lng: 77.0689 },
  'delhi|east delhi': { lat: 28.6279, lng: 77.2948 },
  'delhi|central delhi': { lat: 28.6519, lng: 77.2315 },

  // Goa
  'goa|north goa': { lat: 15.54, lng: 73.82 },
  'goa|south goa': { lat: 15.2736, lng: 73.9581 },
  'goa|panaji': { lat: 15.4909, lng: 73.8278 },

  // Gujarat
  'gujarat|ahmedabad': { lat: 23.0225, lng: 72.5714 },
  'gujarat|surat': { lat: 21.1702, lng: 72.8311 },
  'gujarat|vadodara': { lat: 22.3072, lng: 73.1812 },
  'gujarat|rajkot': { lat: 22.3039, lng: 70.8022 },
  'gujarat|bhavnagar': { lat: 21.7645, lng: 72.1519 },
  'gujarat|jamnagar': { lat: 22.4707, lng: 70.0577 },
  'gujarat|junagadh': { lat: 21.5222, lng: 70.4579 },
  'gujarat|gandhinagar': { lat: 23.2156, lng: 72.6369 },
  'gujarat|anand': { lat: 22.5645, lng: 72.9289 },
  'gujarat|mehsana': { lat: 23.588, lng: 72.3693 },
  'gujarat|banaskantha': { lat: 24.1724, lng: 72.4346 },

  // Haryana & Himachal Pradesh
  'haryana|gurugram': { lat: 28.4595, lng: 77.0266 },
  'haryana|faridabad': { lat: 28.4089, lng: 77.3178 },
  'haryana|karnal': { lat: 29.6857, lng: 76.9905 },
  'haryana|hisar': { lat: 29.1492, lng: 75.7217 },
  'haryana|rohtak': { lat: 28.8955, lng: 76.6066 },
  'haryana|ambala': { lat: 30.3782, lng: 76.7767 },
  'haryana|panipat': { lat: 29.3909, lng: 76.9635 },
  'haryana|sonipat': { lat: 28.9931, lng: 77.0151 },
  'himachal pradesh|shimla': { lat: 31.1048, lng: 77.1734 },
  'himachal pradesh|kangra': { lat: 32.0998, lng: 76.2691 },
  'himachal pradesh|mandi': { lat: 31.708, lng: 76.9318 },
  'himachal pradesh|solan': { lat: 30.9045, lng: 77.0967 },

  // Jammu & Kashmir / Jharkhand
  'jammu and kashmir|srinagar': { lat: 34.0837, lng: 74.7973 },
  'jammu and kashmir|jammu': { lat: 32.7266, lng: 74.857 },
  'jharkhand|ranchi': { lat: 23.3441, lng: 85.3096 },
  'jharkhand|jamshedpur': { lat: 22.8046, lng: 86.2029 },
  'jharkhand|dhanbad': { lat: 23.7957, lng: 86.4304 },
  'jharkhand|bokaro': { lat: 23.6693, lng: 86.1511 },

  // Karnataka (full coverage + common names)
  'karnataka|bangalore': { lat: 12.9716, lng: 77.5946 },
  'karnataka|bengaluru': { lat: 12.9716, lng: 77.5946 },
  'karnataka|mysuru': { lat: 12.2958, lng: 76.6394 },
  'karnataka|belagavi': { lat: 15.8497, lng: 74.4977 },
  'karnataka|dharwad': { lat: 15.4589, lng: 75.0078 },
  'karnataka|mangaluru': { lat: 12.9141, lng: 74.856 },
  'karnataka|kalaburagi': { lat: 17.3297, lng: 76.8343 },
  'karnataka|shivamogga': { lat: 13.9299, lng: 75.5681 },
  'karnataka|tumakuru': { lat: 13.3379, lng: 77.1173 },
  'karnataka|ballari': { lat: 15.1394, lng: 76.9214 },
  'karnataka|vijayapura': { lat: 16.8302, lng: 75.71 },
  'karnataka|davangere': { lat: 14.4644, lng: 75.9218 },
  'karnataka|udupi': { lat: 13.3409, lng: 74.7421 },
  'karnataka|hassan': { lat: 13.0033, lng: 76.1004 },
  'karnataka|kolar': { lat: 13.1362, lng: 78.1291 },
  'karnataka|mandya': { lat: 12.5218, lng: 76.8951 },
  'karnataka|raichur': { lat: 16.212, lng: 77.3439 },
  'karnataka|bidar': { lat: 17.9104, lng: 77.5199 },
  'karnataka|chikkamagaluru': { lat: 13.3161, lng: 75.772 },
  'karnataka|bagalkot': { lat: 16.1691, lng: 75.6615 },
  'karnataka|haveri': { lat: 14.7951, lng: 75.3991 },
  'karnataka|gadag': { lat: 15.4315, lng: 75.6355 },
  'karnataka|koppal': { lat: 15.3505, lng: 76.1548 },
  'karnataka|chitradurga': { lat: 14.2251, lng: 76.398 },
  'karnataka|chikkaballapur': { lat: 13.4355, lng: 77.7315 },
  'karnataka|ramanagara': { lat: 12.7209, lng: 77.2799 },
  'karnataka|yadgir': { lat: 16.77, lng: 77.1376 },
  'karnataka|chamarajanagar': { lat: 11.9261, lng: 76.9437 },
  'karnataka|kodagu': { lat: 12.4244, lng: 75.7382 },
  'karnataka|uttara kannada': { lat: 14.8136, lng: 74.1297 },
  'karnataka|vijayanagara': { lat: 15.2689, lng: 76.3909 },

  // Kerala
  'kerala|kochi': { lat: 9.9312, lng: 76.2673 },
  'kerala|thiruvananthapuram': { lat: 8.5241, lng: 76.9366 },
  'kerala|kozhikode': { lat: 11.2588, lng: 75.7804 },
  'kerala|thrissur': { lat: 10.5276, lng: 76.2144 },
  'kerala|kollam': { lat: 8.8932, lng: 76.6141 },
  'kerala|palakkad': { lat: 10.7867, lng: 76.6548 },
  'kerala|malappuram': { lat: 11.051, lng: 76.0711 },
  'kerala|kannur': { lat: 11.8745, lng: 75.3704 },
  'kerala|kottayam': { lat: 9.5916, lng: 76.5222 },
  'kerala|alappuzha': { lat: 9.4981, lng: 76.3388 },
  'kerala|idukki': { lat: 9.9189, lng: 77.1025 },
  'kerala|wayanad': { lat: 11.6854, lng: 76.132 },

  // Madhya Pradesh
  'madhya pradesh|bhopal': { lat: 23.2599, lng: 77.4126 },
  'madhya pradesh|indore': { lat: 22.7196, lng: 75.8577 },
  'madhya pradesh|jabalpur': { lat: 23.1815, lng: 79.9864 },
  'madhya pradesh|gwalior': { lat: 26.2183, lng: 78.1828 },
  'madhya pradesh|ujjain': { lat: 23.1765, lng: 75.7885 },
  'madhya pradesh|sagar': { lat: 23.8388, lng: 78.7378 },
  'madhya pradesh|rewa': { lat: 24.5362, lng: 81.3037 },
  'madhya pradesh|satna': { lat: 24.6005, lng: 80.8322 },
  'madhya pradesh|sehore': { lat: 23.2029, lng: 77.0851 },

  // Maharashtra
  'maharashtra|nashik': { lat: 19.9975, lng: 73.7898 },
  'maharashtra|pune': { lat: 18.5204, lng: 73.8567 },
  'maharashtra|mumbai': { lat: 19.076, lng: 72.8777 },
  'maharashtra|navi mumbai': { lat: 19.033, lng: 73.0297 },
  'maharashtra|nagpur': { lat: 21.1458, lng: 79.0882 },
  'maharashtra|sangli': { lat: 16.8524, lng: 74.5815 },
  'maharashtra|satara': { lat: 17.6805, lng: 74.0183 },
  'maharashtra|kolhapur': { lat: 16.705, lng: 74.2433 },
  'maharashtra|solapur': { lat: 17.6599, lng: 75.9064 },
  'maharashtra|thane': { lat: 19.2183, lng: 72.9781 },
  'maharashtra|chhatrapati sambhajinagar': { lat: 19.8762, lng: 75.3433 },
  'maharashtra|ahilyanagar': { lat: 19.0948, lng: 74.748 },
  'maharashtra|jalgaon': { lat: 21.0077, lng: 75.5626 },
  'maharashtra|amravati': { lat: 20.932, lng: 77.7523 },
  'maharashtra|akola': { lat: 20.7002, lng: 77.0082 },
  'maharashtra|latur': { lat: 18.4088, lng: 76.5604 },
  'maharashtra|nanded': { lat: 19.1383, lng: 77.321 },
  'maharashtra|dhule': { lat: 20.9042, lng: 74.7749 },
  'maharashtra|ratnagiri': { lat: 16.9902, lng: 73.312 },

  // Odisha
  'odisha|bhubaneswar': { lat: 20.2961, lng: 85.8245 },
  'odisha|khordha': { lat: 20.182, lng: 85.616 },
  'odisha|cuttack': { lat: 20.4625, lng: 85.883 },
  'odisha|sambalpur': { lat: 21.4669, lng: 83.9812 },
  'odisha|rourkela': { lat: 22.2604, lng: 84.8536 },

  // Punjab
  'punjab|jalandhar': { lat: 31.326, lng: 75.5762 },
  'punjab|ludhiana': { lat: 30.901, lng: 75.8573 },
  'punjab|amritsar': { lat: 31.634, lng: 74.8723 },
  'punjab|patiala': { lat: 30.3398, lng: 76.3869 },
  'punjab|bathinda': { lat: 30.211, lng: 74.9455 },
  'punjab|mohali': { lat: 30.7046, lng: 76.7179 },

  // Rajasthan
  'rajasthan|jaipur': { lat: 26.9124, lng: 75.7873 },
  'rajasthan|jodhpur': { lat: 26.2389, lng: 73.0243 },
  'rajasthan|udaipur': { lat: 24.5854, lng: 73.7125 },
  'rajasthan|kota': { lat: 25.2138, lng: 75.8648 },
  'rajasthan|ajmer': { lat: 26.4499, lng: 74.6399 },
  'rajasthan|bikaner': { lat: 28.0229, lng: 73.3119 },
  'rajasthan|alwar': { lat: 27.553, lng: 76.6346 },
  'rajasthan|sikar': { lat: 27.6094, lng: 75.1398 },

  // Tamil Nadu
  'tamil nadu|chennai': { lat: 13.0827, lng: 80.2707 },
  'tamil nadu|erode': { lat: 11.341, lng: 77.7172 },
  'tamil nadu|coimbatore': { lat: 11.0168, lng: 76.9558 },
  'tamil nadu|madurai': { lat: 9.9252, lng: 78.1198 },
  'tamil nadu|tiruchirappalli': { lat: 10.7905, lng: 78.7047 },
  'tamil nadu|salem': { lat: 11.6643, lng: 78.146 },
  'tamil nadu|tirunelveli': { lat: 8.7139, lng: 77.7567 },
  'tamil nadu|tiruppur': { lat: 11.1085, lng: 77.3411 },
  'tamil nadu|vellore': { lat: 12.9165, lng: 79.1325 },
  'tamil nadu|thanjavur': { lat: 10.787, lng: 79.1378 },
  'tamil nadu|thoothukudi': { lat: 8.7642, lng: 78.1348 },
  'tamil nadu|dindigul': { lat: 10.3624, lng: 77.9695 },
  'tamil nadu|kancheepuram': { lat: 12.8342, lng: 79.7036 },
  'tamil nadu|hosur': { lat: 12.7409, lng: 77.8253 },
  'tamil nadu|krishnagiri': { lat: 12.5186, lng: 78.2137 },

  // Telangana
  'telangana|hyderabad': { lat: 17.385, lng: 78.4867 },
  'telangana|warangal': { lat: 17.9689, lng: 79.5941 },
  'telangana|nizamabad': { lat: 18.6725, lng: 78.0941 },
  'telangana|karimnagar': { lat: 18.4386, lng: 79.1288 },
  'telangana|khammam': { lat: 17.2473, lng: 80.1514 },
  'telangana|rangareddy': { lat: 17.3891, lng: 78.3292 },

  // Uttar Pradesh
  'uttar pradesh|agra': { lat: 27.1767, lng: 78.0081 },
  'uttar pradesh|ghazipur': { lat: 25.5858, lng: 83.563 },
  'uttar pradesh|bulandshahr': { lat: 28.4069, lng: 77.8498 },
  'uttar pradesh|lucknow': { lat: 26.8467, lng: 80.9462 },
  'uttar pradesh|kanpur': { lat: 26.4499, lng: 80.3319 },
  'uttar pradesh|varanasi': { lat: 25.3176, lng: 82.9739 },
  'uttar pradesh|prayagraj': { lat: 25.4358, lng: 81.8463 },
  'uttar pradesh|meerut': { lat: 28.9845, lng: 77.7064 },
  'uttar pradesh|noida': { lat: 28.5355, lng: 77.391 },
  'uttar pradesh|gautam buddha nagar': { lat: 28.5355, lng: 77.391 },
  'uttar pradesh|ghaziabad': { lat: 28.6692, lng: 77.4538 },
  'uttar pradesh|bareilly': { lat: 28.367, lng: 79.4304 },
  'uttar pradesh|gorakhpur': { lat: 26.7606, lng: 83.3732 },
  'uttar pradesh|aligarh': { lat: 27.8974, lng: 78.088 },
  'uttar pradesh|moradabad': { lat: 28.8386, lng: 78.7733 },
  'uttar pradesh|mathura': { lat: 27.4924, lng: 77.6737 },

  // Uttarakhand
  'uttarakhand|dehradun': { lat: 30.3165, lng: 78.0322 },
  'uttarakhand|haridwar': { lat: 29.9457, lng: 78.1642 },
  'uttarakhand|nainital': { lat: 29.3919, lng: 79.4542 },
  'uttarakhand|haldwani': { lat: 29.2183, lng: 79.513 },

  // West Bengal
  'west bengal|kolkata': { lat: 22.5726, lng: 88.3639 },
  'west bengal|howrah': { lat: 22.5958, lng: 88.2636 },
  'west bengal|darjeeling': { lat: 27.041, lng: 88.2663 },
  'west bengal|siliguri': { lat: 26.7271, lng: 88.3953 },
  'west bengal|asansol': { lat: 23.6739, lng: 86.9524 },
  'west bengal|bardhaman': { lat: 23.2324, lng: 87.8615 },
  'west bengal|hooghly': { lat: 22.8963, lng: 88.2461 },
  'west bengal|murshidabad': { lat: 24.1759, lng: 88.2802 },
};

const KNOWN_STATES = Object.keys(STATE_CENTROIDS);

export function resolveStateKey(rawState: string): string | null {
  const norm = normaliseKey(rawState);
  if (!norm || norm.length < 2) return null;
  if (STATE_CENTROIDS[norm]) return norm;
  const alias = STATE_ALIASES[norm] ?? STATE_ALIASES[norm.replace(/\s+/g, '')];
  if (alias && STATE_CENTROIDS[alias]) return alias;

  // Bounded typo tolerance for Indian state names (e.g. "Karanataka" -> "karnataka").
  if (norm.length >= 4) {
    let best: { state: string; dist: number } | null = null;
    const maxDist = norm.length >= 6 ? 2 : 1;
    for (const st of KNOWN_STATES) {
      const d = levenshtein(norm, st);
      if (d <= maxDist && (!best || d < best.dist)) {
        best = { state: st, dist: d };
      }
    }
    if (best) return best.state;
  }

  return null;
}

function matchDistrictWithinState(stateKey: string, token: string): { key: string; coords: LatLng } | null {
  if (!token || token.length < 2) return null;

  const aliased = DISTRICT_ALIASES[token] ?? token;
  const canonicalKey = DISTRICT_ALIASES[aliased] ?? aliased;
  const exact = DISTRICT_CENTROIDS[`${stateKey}|${canonicalKey}`] ?? DISTRICT_CENTROIDS[`${stateKey}|${aliased}`] ?? DISTRICT_CENTROIDS[`${stateKey}|${token}`];
  if (exact) return { key: canonicalKey, coords: exact };

  // Fuzzy match against districts belonging to this state (handles typos like "Banglore", "Coimbature", etc.).
  if (token.length >= 4) {
    const prefix = `${stateKey}|`;
    const candidates: Array<{ name: string; canonicalKey: string; coords: LatLng }> = [];
    for (const [k, coords] of Object.entries(DISTRICT_CENTROIDS)) {
      if (k.startsWith(prefix)) {
        const name = k.slice(prefix.length);
        candidates.push({ name, canonicalKey: DISTRICT_ALIASES[name] ?? name, coords });
      }
    }
    for (const [aliasKey, target] of Object.entries(DISTRICT_ALIASES)) {
      const coords = DISTRICT_CENTROIDS[`${stateKey}|${target}`];
      if (coords) candidates.push({ name: aliasKey, canonicalKey: target, coords });
    }
    let best: { key: string; coords: LatLng; dist: number } | null = null;
    const maxDist = token.length >= 6 ? 2 : 1;
    for (const c of candidates) {
      const d = levenshtein(token, c.name);
      if (d <= maxDist && (!best || d < best.dist)) {
        best = { key: c.canonicalKey, coords: c.coords, dist: d };
      }
    }
    if (best) return { key: best.key, coords: best.coords };
  }

  return null;
}

function resolveDistrictWithinState(stateKey: string, rawDistrict: string): { key: string; coords: LatLng } | null {
  const token = cleanPlaceToken(rawDistrict);
  if (!token || token.length < 2) return null;

  const direct = matchDistrictWithinState(stateKey, token);
  if (direct) return direct;

  // Handle inputs like "Bangalore, Karnataka" or "Bangalore South" when exact district name didn't match.
  const withoutState = token
    .replace(new RegExp(`\\b${stateKey.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'g'), ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (withoutState && withoutState !== token) {
    const m = matchDistrictWithinState(stateKey, withoutState);
    if (m) return m;
  }

  const withoutZone = (withoutState || token)
    .replace(/\b(north|south|east|west|central)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (withoutZone && withoutZone !== token) {
    const m = matchDistrictWithinState(stateKey, withoutZone);
    if (m) return m;
  }

  // Known Indian state + plausible alphabetic district name -> state centroid fallback.
  if (/[a-z]{2,}/.test(token)) {
    const stateCoords = STATE_CENTROIDS[stateKey];
    if (stateCoords) return { key: withoutState || token, coords: stateCoords };
  }

  return null;
}

/** Cluster key for batching: normalised "state|district". */
export function clusterKey(state: string, district: string): string {
  const s = resolveStateKey(state) ?? normaliseKey(state);
  if (s && STATE_CENTROIDS[s]) {
    const resolved = resolveDistrictWithinState(s, district);
    if (resolved) return `${s}|${resolved.key}`;
  }
  const dRaw = cleanPlaceToken(district) || normaliseKey(district);
  const d = DISTRICT_ALIASES[dRaw] ?? dRaw;
  return `${s}|${d}`;
}

/** District-level fallback centroid (supports common Indian aliases & spelling typos), or null if unknown. */
export function districtCentroid(state: string, district: string): LatLng | null {
  const direct = DISTRICT_CENTROIDS[`${normaliseKey(state)}|${normaliseKey(district)}`];
  if (direct) return direct;

  const stateKey = resolveStateKey(state);
  if (!stateKey) return null;

  return resolveDistrictWithinState(stateKey, district)?.coords ?? null;
}

export interface LocatedProfile {
  latitude?: number | null;
  longitude?: number | null;
  state?: string | null;
  district?: string | null;
}

export interface ResolvedLocation extends LatLng {
  source: 'coordinates' | 'district-centroid';
}

/** Prefer exact coordinates; fall back to the district centroid; else null. */
export function resolveLocation(p: LocatedProfile | null | undefined): ResolvedLocation | null {
  if (!p) return null;
  if (isValidLatLng(p.latitude, p.longitude)) {
    return { lat: p.latitude as number, lng: p.longitude as number, source: 'coordinates' };
  }
  if (p.state && p.district) {
    const c = districtCentroid(p.state, p.district);
    if (c) return { ...c, source: 'district-centroid' };
  }
  return null;
}
