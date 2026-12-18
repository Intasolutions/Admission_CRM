import React, { useState, useEffect, useMemo } from 'react';
import { PieChart, TrendingUp, Users, Target } from 'lucide-react';
import api from '../../api/client';
import { asList } from '../../api/lists';

// Text colours chosen for >= 4.5:1 contrast on white / #f8fafc.
const TEXT_MAIN = '#0f172a';
const TEXT_SUB = '#475569';
const TEXT_SUCCESS = '#047857';
const TEXT_BRAND = '#1d4ed8';

// Forecast tiles, campaign performance and the sales-rep table. Shown as a tab of the Reports screen.
const TeamOverview = ({ pipelineId = '', campaignId = '' }) => {
  const [pipelineStats, setPipelineStats] = useState(null);
  const [campaigns, setCampaigns] = useState([]);
  const [users, setUsers] = useState([]);
  const [leads, setLeads] = useState([]);
  const [stages, setStages] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const fetchData = async () => {
      try {
        // allSettled: a section the user may not access (e.g. campaigns) must not blank the page
        // The panel is remounted when the pipeline or campaign filter changes, so this runs once per choice
        const pipelineParams = pipelineId ? { pipeline_id: pipelineId } : undefined;
        const statsParams = { ...(pipelineId ? { pipeline_id: pipelineId } : {}), ...(campaignId ? { campaign: campaignId } : {}) };
        const leadParams = { ...(pipelineId ? { pipeline_id: pipelineId } : {}), ...(campaignId ? { campaign: campaignId } : {}) };
        const [statsRes, campRes, usersRes, leadsRes, stagesRes] = await Promise.allSettled([
          api.get('leads/pipeline_stats/', { params: statsParams }),
          api.get('campaigns/'),
          api.get('users/'),
          api.get('leads/?no_pagination=true', { params: leadParams }),
          api.get('stages/', { params: pipelineParams })
        ]);
        const list = (r) => (r.status === 'fulfilled' ? asList(r.value.data) : []);
        const campaignList = list(campRes);
        const leadList = list(leadsRes);
        const stageList = list(stagesRes);
        if (statsRes.status === 'fulfilled') setPipelineStats(statsRes.value.data);
        setCampaigns(campaignList);
        setUsers(list(usersRes));
        setLeads(leadList);
        setStages(stageList);
      } catch (err) {
        console.error(err);
      } finally {
        setLoading(false);
      }
    };
    fetchData();
  }, [pipelineId, campaignId]);

  const employeeStats = useMemo(() => {
    if (!users.length || !leads.length) return [];
    const kindById = new Map(stages.map(s => [String(s.id), s.kind || 'open']));
    // Won = stage kind 'won' (prefer the lead payload's stage_kind)
    const isWon = (l) => (l.stage_kind || kindById.get(String(l.stage))) === 'won';
    return users.map(u => {
      const userLeads = leads.filter(l => l.assigned_to === u.id);
      const won = userLeads.filter(isWon);
      const conversionRate = userLeads.length ? Math.round((won.length / userLeads.length) * 100) : 0;
      const pipelineValue = userLeads.reduce((sum, l) => sum + (parseFloat(l.deal_value) || 0), 0);
      const wonValue = won.reduce((sum, l) => sum + (parseFloat(l.deal_value) || 0), 0);
      return {
        ...u,
        leadsCount: userLeads.length,
        wonCount: won.length,
        conversionRate,
        pipelineValue,
        wonValue
      };
    }).sort((a, b) => b.wonValue - a.wonValue);
  }, [users, leads, stages]);

  if (loading) return <p role="status" style={{ color: TEXT_SUB }}>Loading…</p>;

  return (
    <>
      <div className="stat-grid" style={{ marginBottom: '32px' }}>
        <div style={{ flex: 1, minWidth: '220px', background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '8px', padding: '20px', display: 'flex', flexDirection: 'column', gap: '12px', boxShadow: '0 1px 2px 0 rgba(15, 23, 42, 0.05)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: '11px', color: TEXT_SUB, fontWeight: '600', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Forecasted Revenue</span>
            <TrendingUp size={18} color={TEXT_SUB} aria-hidden="true" />
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginTop: '2px' }}>
            <span style={{ fontSize: '24px', fontWeight: '700', color: TEXT_MAIN, letterSpacing: '-0.02em' }}>₹{Math.round(pipelineStats?.total_forecasted_revenue || 0).toLocaleString('en-IN')}</span>
          </div>
        </div>

        <div style={{ flex: 1, minWidth: '220px', background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '8px', padding: '20px', display: 'flex', flexDirection: 'column', gap: '12px', boxShadow: '0 1px 2px 0 rgba(15, 23, 42, 0.05)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: '11px', color: TEXT_SUB, fontWeight: '600', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Won Deals</span>
            <Users size={18} color={TEXT_SUB} aria-hidden="true" />
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginTop: '2px' }}>
            <span style={{ fontSize: '24px', fontWeight: '700', color: TEXT_MAIN, letterSpacing: '-0.02em' }}>{pipelineStats?.won_leads_count || 0}</span>
          </div>
        </div>

        <div style={{ flex: 1, minWidth: '220px', background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '8px', padding: '20px', display: 'flex', flexDirection: 'column', gap: '12px', boxShadow: '0 1px 2px 0 rgba(15, 23, 42, 0.05)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: '11px', color: TEXT_SUB, fontWeight: '600', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Active Campaigns</span>
            <Target size={18} color={TEXT_SUB} aria-hidden="true" />
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginTop: '2px' }}>
            <span style={{ fontSize: '24px', fontWeight: '700', color: TEXT_MAIN, letterSpacing: '-0.02em' }}>{campaigns.filter(c => c.status === 'active').length}</span>
          </div>
        </div>
      </div>

      <div className="glass-card" style={{ padding: '32px', background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '8px' }}>
        <h3 style={{ fontSize: '18px', fontWeight: '700', marginBottom: '24px', display: 'flex', alignItems: 'center', gap: '12px' }}>
          <PieChart size={20} color="#1d4ed8" /> Campaign Performance
        </h3>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
           {campaigns.length === 0 ? (
             <p style={{ color: TEXT_SUB, textAlign: 'center', padding: '40px' }}>No campaigns to analyze.</p>
           ) : (
             campaigns.map(camp => (
               <div key={camp.id}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px' }}>
                    <span style={{ fontWeight: '600', fontSize: '14px', color: TEXT_MAIN }}>{camp.name}</span>
                    <span style={{ fontSize: '13px', color: TEXT_SUB }}>{camp.lead_count} leads</span>
                  </div>
                  <div style={{ height: '8px', background: '#f1f5f9', borderRadius: '4px', overflow: 'hidden' }}>
                    <div
                      style={{ height: '100%', width: `${Math.min(100, (camp.lead_count / 20) * 100)}%`, background: '#2563eb', borderRadius: '4px', transition: 'width 0.6s ease' }}
                    />
                  </div>
               </div>
             ))
           )}
        </div>
      </div>

      {/* Sales Representative Performance Section */}
      <div className="glass-card" style={{ padding: '32px', marginTop: '40px', background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '8px', boxShadow: '0 1px 3px 0 rgba(0, 0, 0, 0.05)' }}>
        <h3 style={{ fontSize: '18px', fontWeight: '700', marginBottom: '24px', display: 'flex', alignItems: 'center', gap: '12px' }}>
          <Users size={20} color="#1d4ed8" /> Sales Representative Performance
        </h3>
        <div style={{ overflowX: 'auto' }}>
          <table className="data-table" style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13.5px' }}>
            <thead>
              <tr style={{ background: '#f8fafc', borderBottom: '1px solid #f1f5f9' }}>
                <th scope="col" style={{ textAlign: 'left', padding: '14px 16px', color: TEXT_SUB, fontWeight: '600' }}>Representative</th>
                <th scope="col" style={{ textAlign: 'left', padding: '14px 16px', color: TEXT_SUB, fontWeight: '600' }}>Leads Assigned</th>
                <th scope="col" style={{ textAlign: 'left', padding: '14px 16px', color: TEXT_SUB, fontWeight: '600' }}>Closed Won</th>
                <th scope="col" style={{ textAlign: 'left', padding: '14px 16px', color: TEXT_SUB, fontWeight: '600' }}>Pipeline Value</th>
                <th scope="col" style={{ textAlign: 'left', padding: '14px 16px', color: TEXT_SUB, fontWeight: '600' }}>Won Value</th>
                <th scope="col" style={{ textAlign: 'left', padding: '14px 16px', color: TEXT_SUB, fontWeight: '600' }}>Win Rate</th>
              </tr>
            </thead>
            <tbody>
              {employeeStats.length === 0 ? (
                <tr>
                  <td colSpan="6" style={{ padding: '24px', textAlign: 'center', color: TEXT_SUB, fontStyle: 'italic' }}>
                    No sales representative statistics available.
                  </td>
                </tr>
              ) : (
                employeeStats.map(emp => (
                  <tr key={emp.id} className="table-row-hover" style={{ borderBottom: '1px solid #f1f5f9' }}>
                    <td style={{ padding: '14px 16px', fontWeight: '600', color: TEXT_MAIN, display: 'flex', alignItems: 'center', gap: '10px' }}>
                      <div style={{ 
                        width: '28px', 
                        height: '28px', 
                        borderRadius: '50%', 
                        background: '#f1f5f9', 
                        border: '1px solid #cbd5e1', 
                        display: 'flex', 
                        alignItems: 'center', 
                        justifyContent: 'center', 
                        fontSize: '11px', 
                        fontWeight: '700', 
                        color: TEXT_MAIN 
                      }}>
                        {emp.username?.[0]?.toUpperCase()}
                      </div>
                      {emp.username}
                    </td>
                    <td style={{ padding: '14px 16px', color: '#334155' }}>{emp.leadsCount}</td>
                    <td style={{ padding: '14px 16px', color: TEXT_SUCCESS, fontWeight: '600' }}>{emp.wonCount}</td>
                    <td style={{ padding: '14px 16px', color: '#334155' }}>₹{emp.pipelineValue.toLocaleString('en-IN')}</td>
                    <td style={{ padding: '14px 16px', color: TEXT_BRAND, fontWeight: '700' }}>₹{emp.wonValue.toLocaleString('en-IN')}</td>
                    <td style={{ padding: '14px 16px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <div style={{ flex: 1, minWidth: '60px', height: '6px', background: '#f1f5f9', borderRadius: '3px', overflow: 'hidden' }}>
                          <div style={{ height: '100%', width: `${emp.conversionRate}%`, background: '#10b981', borderRadius: '3px' }} />
                        </div>
                        <span style={{ fontWeight: '700', color: TEXT_MAIN }}>{emp.conversionRate}%</span>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
};

export default TeamOverview;
