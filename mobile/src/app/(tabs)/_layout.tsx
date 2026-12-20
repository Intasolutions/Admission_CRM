import { Ionicons } from '@expo/vector-icons';
import { Tabs } from 'expo-router';

import { useAuth } from '../../lib/auth';
import { colors } from '../../lib/theme';

type Icon = keyof typeof Ionicons.glyphMap;
const icon = (name: Icon) =>
  function TabIcon({ color, size }: { color: unknown; size: number }) {
    return <Ionicons name={name} color={color as string} size={size} />;
  };

export default function TabsLayout() {
  const { isManager, can } = useAuth();
  return (
    <Tabs screenOptions={{ tabBarActiveTintColor: colors.primary, headerStyle: { backgroundColor: colors.card }, headerTitleStyle: { fontWeight: '700' } }}>
      <Tabs.Screen name="index" options={{ title: 'My Day', tabBarIcon: icon('sunny-outline') }} />
      <Tabs.Screen name="leads" options={{ title: 'Leads', tabBarIcon: icon('people-outline') }} />
      <Tabs.Screen name="queue" options={{ title: 'Queue', tabBarIcon: icon('layers-outline'), href: can('leads.change_stage') || can('leads.edit') ? undefined : null }} />
      <Tabs.Screen name="team" options={{ title: 'Team', tabBarIcon: icon('stats-chart-outline'), href: isManager ? undefined : null }} />
      <Tabs.Screen name="me" options={{ title: 'Me', tabBarIcon: icon('wallet-outline') }} />
    </Tabs>
  );
}
