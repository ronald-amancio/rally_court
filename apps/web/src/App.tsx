import { BarChart3, CalendarDays, LayoutDashboard, LogOut, Menu, Moon, Package, Settings, ShoppingCart, Sun, Users, X } from 'lucide-react';
import { useEffect, useState } from 'react';

const navItems = [
  ['Dashboard', LayoutDashboard], ['Reservations', CalendarDays], ['Customers', Users],
  ['Sales', ShoppingCart], ['Inventory', Package], ['Reports', BarChart3], ['Settings', Settings]
] as const;

const metrics = [
  { label: "Today's bookings", value: '0', note: 'Active reservations today', color: 'teal' },
  { label: 'Monthly revenue', value: '\u20B10', note: 'Total for November 2026', color: 'blue' },
  { label: 'Available courts', value: '8', note: 'Across four sports', color: 'purple' },
  { label: 'Total reservations', value: '0', note: 'This month', color: 'orange' }
];

export function App() {
  const [menuOpen, setMenuOpen] = useState(false);
  const [light, setLight] = useState(false);
  useEffect(() => {
    document.documentElement.dataset.theme = light ? 'light' : 'dark';
  }, [light]);

  return <div className="app-shell">
    <aside className={menuOpen ? 'sidebar open' : 'sidebar'} aria-label="Primary navigation">
      <div className="brand"><div className="brand-mark">RC</div><div><strong>Rally Court</strong><small>Reservation System</small></div><button className="icon mobile-only" onClick={() => setMenuOpen(false)} aria-label="Close menu"><X /></button></div>
      <nav>{navItems.map(([label, Icon], index) => <button className={index === 0 ? 'nav-item active' : 'nav-item'} key={label}><Icon /><span>{label}</span></button>)}</nav>
      <div className="account"><div className="avatar">R</div><div><strong>ronsynt</strong><small>ronsynt@gmail.com</small><small>Web v0.1.0  API v0.1.0</small></div></div>
      <button className="logout"><LogOut /> Logout</button>
    </aside>
    {menuOpen && <button className="scrim" onClick={() => setMenuOpen(false)} aria-label="Close navigation" />}
    <main>
      <header><button className="icon mobile-only" onClick={() => setMenuOpen(true)} aria-label="Open menu"><Menu /></button><div><h1>Dashboard</h1><p>Welcome back, ronsynt!</p></div><button className="theme-toggle" onClick={() => setLight(value => !value)}>{light ? <Moon /> : <Sun />}<span>{light ? 'Dark' : 'Light'} mode</span></button></header>
      <section className="metrics" aria-label="Summary metrics">{metrics.map(item => <article className={`metric ${item.color}`} key={item.label}><span>{item.label}</span><strong>{item.value}</strong><small>{item.note}</small></article>)}</section>
      <section className="dashboard-grid">
        <article className="panel"><h2>Revenue trend <small>Last 7 days</small></h2><div className="chart"><span>&#8369;4k</span><i /><span>&#8369;3k</span><i /><span>&#8369;2k</span><i /><span>&#8369;1k</span><i /><div className="chart-line" /><div className="dates"><span>Nov 23</span><span>Nov 25</span><span>Nov 27</span><span>Nov 29</span></div></div></article>
        <article className="panel"><h2><CalendarDays /> Upcoming reservations</h2><div className="empty"><CalendarDays /><strong>No upcoming reservations</strong><span>Your confirmed bookings will appear here.</span><button>Find a court</button></div></article>
      </section>
    </main>
  </div>;
}

