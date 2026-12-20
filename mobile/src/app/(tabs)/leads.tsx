import { useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { FlatList, Pressable, Text, TextInput, View } from 'react-native';

import { Empty, ErrorBox, Loading } from '../../components/ui';
import { LeadRow } from '../../components/rows';
import { api, errorText } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { asList, type Lead } from '../../lib/data';
import { colors, space } from '../../lib/theme';

const PAGE = 20;

export default function Leads() {
  const { me } = useAuth();
  const params = useLocalSearchParams<{ assigned?: string }>();
  const [scope, setScope] = useState<'mine' | 'all'>('mine');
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
          assigned_to: person ?? (scope === 'mine' ? myId : undefined),
          user_priority_view: scope === 'mine' && !person ? 'true' : undefined,
          exclude_final: 'true',
        },
      });
      return { list: asList<Lead>(data), more: Boolean((data as { next?: string }).next) };
    },
    [query, scope, person, myId],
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
    </View>
  );
}
