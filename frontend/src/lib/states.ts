export const INDIAN_STATES = [
  'Andhra Pradesh', 'Arunachal Pradesh', 'Assam', 'Bihar', 'Chhattisgarh',
  'Goa', 'Gujarat', 'Haryana', 'Himachal Pradesh', 'Jharkhand',
  'Karnataka', 'Kerala', 'Madhya Pradesh', 'Maharashtra', 'Manipur',
  'Meghalaya', 'Mizoram', 'Nagaland', 'Odisha', 'Punjab',
  'Rajasthan', 'Sikkim', 'Tamil Nadu', 'Telangana', 'Tripura',
  'Uttar Pradesh', 'Uttarakhand', 'West Bengal', 'Delhi',
] as const;

export const INDIAN_DISTRICTS_BY_STATE: Record<string, readonly string[]> = {
  'Andhra Pradesh': ['Visakhapatnam', 'Vijayawada', 'Guntur', 'Tirupati', 'Kurnool', 'Nellore', 'Anantapur', 'Rajahmundry', 'Chittoor'],
  Assam: ['Guwahati', 'Dibrugarh', 'Silchar', 'Jorhat', 'Nagaon'],
  Bihar: ['Patna', 'Gaya', 'Muzaffarpur', 'Bhagalpur', 'Darbhanga', 'Purnia'],
  Chhattisgarh: ['Raipur', 'Bilaspur', 'Durg', 'Bhilai'],
  Delhi: ['New Delhi', 'North West Delhi', 'South Delhi', 'West Delhi', 'East Delhi', 'Central Delhi'],
  Goa: ['North Goa', 'South Goa', 'Panaji'],
  Gujarat: ['Ahmedabad', 'Surat', 'Vadodara', 'Rajkot', 'Bhavnagar', 'Jamnagar', 'Junagadh', 'Gandhinagar', 'Anand', 'Mehsana'],
  Haryana: ['Gurugram', 'Faridabad', 'Karnal', 'Hisar', 'Rohtak', 'Ambala', 'Panipat', 'Sonipat'],
  'Himachal Pradesh': ['Shimla', 'Kangra', 'Mandi', 'Solan'],
  Jharkhand: ['Ranchi', 'Jamshedpur', 'Dhanbad', 'Bokaro'],
  Karnataka: [
    'Bengaluru', 'Bangalore', 'Mysuru', 'Mangaluru', 'Belagavi', 'Dharwad', 'Tumakuru', 'Shivamogga',
    'Ballari', 'Vijayapura', 'Kalaburagi', 'Davangere', 'Udupi', 'Hassan', 'Kolar', 'Mandya',
    'Raichur', 'Bidar', 'Chikkamagaluru', 'Bagalkot', 'Haveri', 'Gadag', 'Koppal', 'Chitradurga',
    'Chikkaballapur', 'Ramanagara', 'Yadgir', 'Chamarajanagar', 'Kodagu', 'Uttara Kannada',
  ],
  Kerala: ['Kochi', 'Thiruvananthapuram', 'Kozhikode', 'Thrissur', 'Kollam', 'Palakkad', 'Malappuram', 'Kannur', 'Kottayam', 'Alappuzha'],
  'Madhya Pradesh': ['Bhopal', 'Indore', 'Jabalpur', 'Gwalior', 'Ujjain', 'Sagar', 'Rewa', 'Satna', 'Sehore'],
  Maharashtra: [
    'Pune', 'Mumbai', 'Navi Mumbai', 'Nashik', 'Nagpur', 'Thane', 'Sangli', 'Satara', 'Kolhapur',
    'Solapur', 'Chhatrapati Sambhajinagar', 'Jalgaon', 'Amravati', 'Akola', 'Latur', 'Nanded', 'Dhule', 'Ratnagiri',
  ],
  Odisha: ['Bhubaneswar', 'Cuttack', 'Khordha', 'Sambalpur', 'Rourkela'],
  Punjab: ['Ludhiana', 'Amritsar', 'Jalandhar', 'Patiala', 'Bathinda', 'Mohali'],
  Rajasthan: ['Jaipur', 'Jodhpur', 'Udaipur', 'Kota', 'Ajmer', 'Bikaner', 'Alwar', 'Sikar'],
  'Tamil Nadu': [
    'Chennai', 'Coimbatore', 'Erode', 'Madurai', 'Tiruchirappalli', 'Salem', 'Tirunelveli',
    'Tiruppur', 'Vellore', 'Thanjavur', 'Thoothukudi', 'Dindigul', 'Kancheepuram', 'Hosur', 'Krishnagiri',
  ],
  Telangana: ['Hyderabad', 'Warangal', 'Nizamabad', 'Karimnagar', 'Khammam', 'Rangareddy'],
  'Uttar Pradesh': [
    'Lucknow', 'Noida', 'Ghaziabad', 'Kanpur', 'Agra', 'Varanasi', 'Prayagraj', 'Meerut',
    'Bareilly', 'Gorakhpur', 'Aligarh', 'Moradabad', 'Mathura', 'Ghazipur', 'Bulandshahr',
  ],
  Uttarakhand: ['Dehradun', 'Haridwar', 'Nainital', 'Haldwani'],
  'West Bengal': ['Kolkata', 'Howrah', 'Siliguri', 'Darjeeling', 'Asansol', 'Bardhaman', 'Hooghly', 'Murshidabad'],
};

const STATE_LOOKUP: Record<string, string> = {
  karanataka: 'Karnataka',
  karnatka: 'Karnataka',
  maharastra: 'Maharashtra',
  tamilnadu: 'Tamil Nadu',
  telengana: 'Telangana',
  uttarpradesh: 'Uttar Pradesh',
  madhyapradesh: 'Madhya Pradesh',
  westbengal: 'West Bengal',
  dehli: 'Delhi',
  'new delhi': 'Delhi',
  orissa: 'Odisha',
};

export function getDistrictSuggestions(stateInput: string): readonly string[] {
  const norm = stateInput.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!norm) return [];
  const exact = Object.entries(INDIAN_DISTRICTS_BY_STATE).find(([s]) => s.toLowerCase() === norm);
  if (exact) return exact[1];
  const mapped = STATE_LOOKUP[norm] ?? STATE_LOOKUP[norm.replace(/\s+/g, '')];
  if (mapped && INDIAN_DISTRICTS_BY_STATE[mapped]) return INDIAN_DISTRICTS_BY_STATE[mapped];
  const prefix = Object.entries(INDIAN_DISTRICTS_BY_STATE).find(([s]) => s.toLowerCase().startsWith(norm));
  return prefix ? prefix[1] : [];
}
