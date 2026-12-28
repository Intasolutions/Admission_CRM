import React, { useState } from 'react';
import { Search } from 'lucide-react';
import { publicApi } from '../../api/public';
import { useLoad, usePageMeta } from './usePublic';
import { CollegeCard, PageHead, Skeletons } from './ui';

const SiteColleges = () => {
  usePageMeta('Colleges', 'All colleges we work with, by city.');
  const [q, setQ] = useState('');
  const [city, setCity] = useState('');
  const { data: cities } = useLoad(() => publicApi.cities(), []);
  const { loading, error, data } = useLoad(() => publicApi.colleges({ q, city }), [q, city]);
  return (
    <>
      <PageHead eyebrow="Campuses" title="Colleges" text="Every college we work with. Open one to see its courses and brochures." />
      <div className="wrap">
        <div className="filters">
          <label className="field grow"><Search size={18} aria-hidden="true" />
            <input aria-label="Search colleges" placeholder="Search colleges" value={q} onChange={(e) => setQ(e.target.value)} />
          </label>
          <select aria-label="City" value={city} onChange={(e) => setCity(e.target.value)}>
            <option value="">All cities</option>
            {(cities || []).map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>
        {error && <p className="error" role="alert">Could not load colleges. Please try again.</p>}
        {!loading && !error && data.length === 0 && <p className="empty">No colleges found.</p>}
        <div className="cards section-end">
          {loading && !data && <Skeletons count={6} />}
          {(data || []).map((c, i) => <CollegeCard key={c.id} college={c} index={i} />)}
        </div>
      </div>
    </>
  );
};

export default SiteColleges;
