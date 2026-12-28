import React, { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowRight, Search } from 'lucide-react';
import { publicApi } from '../../api/public';
import { useCompare, useLoad, usePageMeta } from './usePublic';
import { CourseCard, PageHead, Skeletons } from './ui';
import { plural } from './kit';

const SiteCourses = () => {
  usePageMeta('Courses', 'Search courses, filter by city and fees, and compare up to four.');
  const [params] = useSearchParams();
  const [q, setQ] = useState(params.get('q') || '');
  const [city, setCity] = useState(params.get('city') || '');
  const [maxFee, setMaxFee] = useState('');
  const [university, setUniversity] = useState('');
  const { data: universities } = useLoad(() => publicApi.universities(), []);
  const compare = useCompare();
  const { slugs } = compare;
  const { data: cities } = useLoad(() => publicApi.cities(), []);
  const { loading, error, data } = useLoad(() => publicApi.courses({ q, city, university, max_fee: maxFee }), [q, city, university, maxFee]);
  return (
    <>
      <PageHead eyebrow="Catalog" title="Courses" text="Search, filter by city and fee, and compare up to four side by side." />
      <div className="wrap">
        <div className="filters">
          <label className="field grow"><Search size={18} aria-hidden="true" />
            <input aria-label="Search courses" placeholder="Search courses" value={q} onChange={(e) => setQ(e.target.value)} />
          </label>
          <select aria-label="City" value={city} onChange={(e) => setCity(e.target.value)}>
            <option value="">All cities</option>
            {(cities || []).map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
          {universities?.length > 0 && (
            <select aria-label="University" value={university} onChange={(e) => setUniversity(e.target.value)}>
              <option value="">All universities</option>
              {universities.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
            </select>
          )}
          <input aria-label="Maximum fee" type="number" min="0" placeholder="Max fee (₹)" value={maxFee} onChange={(e) => setMaxFee(e.target.value)} />
        </div>
        {error && <p className="error" role="alert">Could not load courses. Please try again.</p>}
        {!loading && !error && data.length === 0 && <p className="empty">No courses match your search.</p>}
        {data && data.length > 0 && <p className="count" role="status">{plural(data.length, 'course')}</p>}
        <div className="cards section-end">
          {loading && !data && <Skeletons count={6} />}
          {(data || []).map((c, i) => <CourseCard key={c.id} course={c} index={i} compare={compare} />)}
        </div>
      </div>

      <AnimatePresence>
        {slugs.length > 0 && (
          <motion.div className="tray" initial={{ y: 100, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 100, opacity: 0 }} transition={{ type: 'spring', stiffness: 220, damping: 24 }}>
            <span>{plural(slugs.length, 'course')} picked{slugs.length === 1 ? ', pick one more' : ''}</span>
            {slugs.length > 1 && <Link className="btn" to="/site/compare">Compare {slugs.length} courses <ArrowRight size={18} aria-hidden="true" /></Link>}
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
};

export default SiteCourses;
