import { useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { FlatList, Pressable, ScrollView, Text, TextInput, View } from 'react-native';

import { Chips, Empty, ErrorBox, Loading, Sheet, T } from '../../components/ui';
import { LeadRow } from '../../components/rows';
import { api, errorText } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { asList, type Lead, type Stage } from '../../lib/data';
import { colors, space } from '../../lib/theme';

const PAGE = 20;

// One-tap lists. `quick` is understood by the server; "unassigned" is the manager's.
const QUICK = [
  { label: 'All open', value: '' },
  { label: 'Overdue', value: 'overdue' },
  { label: 'Due today', value: 'today' },
  { label: 'Never called', value: 'never_called' },
  { label: 'No follow-up', value: 'no_followup' },
];

export default function Leads() {
  const { me, isManager } = useAuth();
  const params = useLocalSearchParams<{ assigned?: string }>();
  const [scope, setScope] = useState<'mine' | 'all'>('mine');
  const [quick, setQuick] = useState('');
  const [soonest, setSoonest] = useState(false);
  const [stage, setStage] = useState<Stage | null>(null);
  const [stagePicker, setStagePicker] = useState(false);
  const [stages, setStages] = useState<Stage[] | null>(null);
  const [text, setText] = useState('');
  const [query, setQuery] = useState('');
  const [rows, setRows] = useState<Lead[]>([]);
  const [page, setPage] = useState(1);
  const [more, setMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // a manager who taps a person on the Team tab lands here showing that person's leads
  const person = params.assigned ? Number(params.assigned) : null;
  const myId = me?.id;

  useEffect(() => {
    const t = setTimeout(() => setQuery(text.trim()), 350);
    return () => clearTimeout(t);
  }, [text]);

  const fetchPage = useCallback(
    async (p: number) => {
      const data = await api('/api/leads/', {
        query: {
          page: p,
          page_size: PAGE,
          search: query,
          assigned_to: quick === 'unassigned' ? 'unassigned' : person ?? (scope === 'mine' ? myId : undefined),
          user_priority_view: scope === 'mine' && !person && !soonest ? 'true' : undefined,
          exclude_final: 'true',
          quick: quick && quick !== 'unassigned' ? quick : undefined,
          sort: soonest ? 'next_call' : undefined,
          stage: stage?.id,
        },
      });
      return { list: asList<Lead>(data), more: Boolean((data as { next?: string }).next) };
    },
    [query, scope, person, myId, quick, soonest, stage],
  );

  const show = useCallback(
    (p: number, result: { list: Lead[]; more: boolean }) => {
      setRows((prev) => (p === 1 ? result.list : [...prev, ...result.list]));
      setMore(result.more);
      setPage(p);
      setError('');
    },
    [],
  );

  // First page again whenever the search or the filter changes
  useEffect(() => {
    let alive = true;
    fetchPage(1)
      .then((r) => alive && show(1, r))
      .catch((e) => alive && setError(errorText((e as { data?: unknown }).data, (e as Error).message)))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [fetchPage, show]);

  // The stage list is only fetched when the person opens the picker
  const openStages = () => {
    setStagePicker(true);
    if (!stages) api('/api/stages/').then((d) => setStages(asList<Stage & { pipeline_name?: string }>(d))).catch(() => setStages([]));
  };

  const loadMore = () => {
    if (!more || loading) return;
    setLoading(true);
    fetchPage(page + 1)
      .then((r) => show(page + 1, r))
      .catch((e) => setError(errorText((e as { data?: unknown }).data, (e as Error).message)))
      .finally(() => setLoading(false));
  };

  const refresh = () =>
    fetchPage(1)
      .then((r) => show(1, r))
      .catch((e) => setError(errorText((e as { data?: unknown }).data, (e as Error).message)));

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <View style={{ padding: space.md, gap: space.sm }}>
        <TextInput
          value={text}
          onChangeText={setText}
          placeholder="Search name or phone"
          placeholderTextColor="#94a3b8"
          style={{ backgroundColor: '#fff', borderRadius: 10, borderWidth: 1, borderColor: colors.border, padding: 10, fontSize: 16 }}
        />
        {person ? (
          <Text style={{ color: colors.muted }}>Showing one person&apos;s leads.</Text>
        ) : (
          <View style={{ flexDirection: 'row', gap: 8 }}>
            {(['mine', 'all'] as const).map((s) => (
              <Pressable key={s} onPress={() => setScope(s)} style={{ paddingHorizontal: 14, paddingVertical: 6, borderRadius: 16, backgroundColor: scope === s ? colors.primary : colors.border }}>
                <Text style={{ color: scope === s ? '#fff' : colors.text, fontWeight: '600' }}>{s === 'mine' ? 'My leads' : 'All I can see'}</Text>
              </Pressable>
            ))}
          </View>
        )}
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
          {[...QUICK, ...(isManager ? [{ label: 'Unassigned', value: 'unassigned' }] : [])].map((q) => (
            <Pressable key={q.value} onPress={() => setQuick(q.value)} style={{ paddingHorizontal: 12, paddingVertical: 6, borderRadius: 16, borderWidth: 1, borderColor: colors.primary, backgroundColor: quick === q.value ? colors.primary : 'transparent' }}>
              <Text style={{ color: quick === q.value ? '#fff' : colors.primary, fontWeight: '600' }}>{q.label}</Text>
            </Pressable>
          ))}
        </ScrollView>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Pressable onPress={openStages} style={{ paddingHorizontal: 12, paddingVertical: 6, borderRadius: 16, backgroundColor: stage ? colors.primary : colors.border }}>
            <Text style={{ color: stage ? '#fff' : colors.text, fontWeight: '600' }}>{stage ? `Stage: ${stage.name}  ×` : 'Any stage'}</Text>
          </Pressable>
          <Pressable onPress={() => setSoonest((v) => !v)} style={{ paddingHorizontal: 12, paddingVertical: 6, borderRadius: 16, backgroundColor: soonest ? colors.primary : colors.border }}>
            <Text style={{ color: soonest ? '#fff' : colors.text, fontWeight: '600' }}>Next call first</Text>
          </Pressable>
        </View>
        <ErrorBox text={error} />
      </View>
      <FlatList
        data={rows}
        keyExtractor={(l) => String(l.id)}
        renderItem={({ item }) => <LeadRow lead={item} />}
        contentContainerStyle={{ padding: space.md, gap: space.sm, paddingBottom: 40 }}
        onEndReached={loadMore}
        onEndReachedThreshold={0.4}
        onRefresh={refresh}
        refreshing={false}
        ListEmptyComponent={loading ? <Loading /> : <Empty text="No leads found." />}
        ListFooterComponent={loading && rows.length ? <Loading /> : undefined}
      />
      <Sheet visible={stagePicker} title="Show one stage" onClose={() => setStagePicker(false)}>
        {stages ? (
          <>
            <Chips
              items={[{ label: 'Any stage', value: 0 }, ...stages.map((st) => ({ label: `${st.name}${(st as { pipeline_name?: string }).pipeline_name ? ` (${(st as { pipeline_name?: string }).pipeline_name})` : ''}`, value: st.id }))]}
              value={stage?.id ?? 0}
              onPick={(id) => {
                setStage(stages.find((st) => st.id === id) ?? null);
                setStagePicker(false);
              }}
            />
            {!stages.length ? <T muted>No stages to show.</T> : null}
          </>
        ) : (
          <Loading />
        )}
      </Sheet>
    </View>
  );
}
