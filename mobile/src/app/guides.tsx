// Pick a course to see its guide.
import { router } from 'expo-router';

import { Card, Empty, ErrorBox, Loading, Screen, T, useLoad } from '../components/ui';
import { api } from '../lib/api';
import { asList } from '../lib/data';

type Course = { id: number; name: string; college_name: string | null };

export default function Guides() {
  const { data, error, loading, refreshing, reload } = useLoad(() => api('/api/courses/').then((d) => asList<Course>(d)));
  return (
    <Screen onRefresh={reload} refreshing={refreshing}>
      <ErrorBox text={error} />
      {loading && !data ? <Loading /> : null}
      {data && !data.length ? <Empty text="No courses yet." /> : null}
      {data?.map((c) => (
        <Card key={c.id} onPress={() => router.push(`/guide/${c.id}`)}>
          <T bold>{c.name}</T>
          {c.college_name ? <T muted small>{c.college_name}</T> : null}
        </Card>
      ))}
    </Screen>
  );
}
