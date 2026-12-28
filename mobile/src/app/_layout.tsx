import * as Notifications from 'expo-notifications';
import { Stack, router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';

import Login from '../components/Login';
import { Loading } from '../components/ui';
import { AuthProvider, useAuth } from '../lib/auth';
import { colors } from '../lib/theme';

function Gate() {
  const { ready, me } = useAuth();

  useEffect(() => {
    // Tapping a follow-up alert opens that lead
    const sub = Notifications.addNotificationResponseReceivedListener((response) => {
      const id = response.notification.request.content.data?.leadId;
      if (id) router.push(`/lead/${id}`);
    });
    return () => sub.remove();
  }, []);

  if (!ready) return <Loading />;
  if (!me) return <Login />;
  return (
    <Stack screenOptions={{ headerStyle: { backgroundColor: colors.card }, headerTintColor: colors.text, contentStyle: { backgroundColor: colors.bg } }}>
      <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
      <Stack.Screen name="lead/[id]" options={{ title: 'Lead' }} />
      <Stack.Screen name="followups" options={{ title: 'Follow-ups' }} />
      <Stack.Screen name="calling" options={{ title: 'Start calling' }} />
      <Stack.Screen name="calls" options={{ title: 'Recent calls' }} />
      <Stack.Screen name="calllists" options={{ title: 'Call lists' }} />
      <Stack.Screen name="calllist/[id]" options={{ title: 'Call list' }} />
      <Stack.Screen name="report/[id]" options={{ title: 'Counsellor' }} />
      <Stack.Screen name="application/[id]" options={{ title: 'Application form' }} />
      <Stack.Screen name="admit/[id]" options={{ title: 'Admit student' }} />
      <Stack.Screen name="fees" options={{ title: 'Fee balances' }} />
      <Stack.Screen name="phonecalls" options={{ title: 'Calls from this phone' }} />
      <Stack.Screen name="recording" options={{ title: 'Call recordings' }} />
      <Stack.Screen name="guides" options={{ title: 'Course guides' }} />
      <Stack.Screen name="guide/[id]" options={{ title: 'Course guide' }} />
    </Stack>
  );
}

export default function Root() {
  return (
    <AuthProvider>
      <StatusBar style="dark" />
      <Gate />
    </AuthProvider>
  );
}
