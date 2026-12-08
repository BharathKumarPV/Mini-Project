import { Link } from 'react-router-dom';
import { Sprout, ExternalLink } from 'lucide-react';

export default function Footer() {
  return (
    <footer className="bg-gray-900 text-gray-400 mt-auto">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
        <div className="grid grid-cols-1 md:grid-cols-4 gap-8">
          {/* Brand */}
          <div className="col-span-1 md:col-span-2">
            <div className="flex items-center gap-2 mb-3">
              <div className="w-8 h-8 bg-[#15803D] rounded-lg flex items-center justify-center">
                <Sprout className="w-5 h-5 text-white" strokeWidth={1.5} />
              </div>
              <span className="text-white font-semibold text-lg">KisanConnect</span>
            </div>
            <p className="text-sm leading-relaxed mb-4 max-w-md text-gray-300">
              India&apos;s agriculture market intelligence and direct produce marketplace. Track mandi prices,
              compare markets, and buy directly from farmers.
            </p>
            <p className="text-xs text-gray-500">
              Market benchmarks powered by{' '}
              <a
                href="https://data.gov.in"
                target="_blank"
                rel="noopener noreferrer"
                className="text-green-400 hover:underline inline-flex items-center gap-0.5"
              >
                data.gov.in <ExternalLink className="w-3 h-3" />
              </a>{' '}
              (AGMARKNET).
            </p>
          </div>

          {/* Market Intelligence */}
          <div>
            <h2 className="text-white font-medium mb-3 text-sm">Market Intelligence</h2>
            <ul className="space-y-2 text-sm">
              <li><Link to="/mandi-prices" className="hover:text-white transition-colors">Mandi Prices</Link></li>
              <li><Link to="/commodities" className="hover:text-white transition-colors">Commodities</Link></li>
              <li><Link to="/price-trends" className="hover:text-white transition-colors">Price Trends</Link></li>
              <li><Link to="/mandi-compare" className="hover:text-white transition-colors">Market Compare</Link></li>
              <li><Link to="/mandi-map" className="hover:text-white transition-colors">Market Map</Link></li>
            </ul>
          </div>

          {/* Platform */}
          <div>
            <h2 className="text-white font-medium mb-3 text-sm">Platform</h2>
            <ul className="space-y-2 text-sm">
              <li><Link to="/marketplace" className="hover:text-white transition-colors">Marketplace</Link></li>
              <li><Link to="/register" className="hover:text-white transition-colors">Register as Farmer</Link></li>
              <li><Link to="/register" className="hover:text-white transition-colors">Register as Buyer</Link></li>
              <li><Link to="/login" className="hover:text-white transition-colors">Sign In</Link></li>
              <li><Link to="/privacy" className="hover:text-white transition-colors">Privacy Policy</Link></li>
              <li><Link to="/terms" className="hover:text-white transition-colors">Terms of Service</Link></li>
            </ul>
          </div>
        </div>

        <div className="mt-10 pt-6 border-t border-gray-800 flex flex-col sm:flex-row justify-between items-center gap-4 text-xs text-gray-500">
          <p>© {new Date().getFullYear()} KisanConnect. All rights reserved.</p>
          <p>Direct Farm-to-Buyer Marketplace · India</p>
        </div>
      </div>
    </footer>
  );
}
