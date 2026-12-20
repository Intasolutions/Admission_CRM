// "Update your last call": shown on My Day and on the lead page until an outcome is saved for the call.
import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { View } from 'react-native';

import { forgetCall, pendingCall, type PendingCall } from '../lib/pendingCall';
import { colors, when } from '../lib/theme';
import { Btn, Card, T } from './ui';

/** Only for this lead when `leadId` is given (the lead page); for any lead otherwise (My Day). */
export default function PendingCallBanner({ leadId, onUpdate, version = 0 }: { leadId?: number; onUpdate: (call: PendingCall) => void; version?: number }) {
  const [call, setCall] = useState<PendingCall | null>(null);

  useFocusEffect(
    useCallback(() => {
      let alive = true;
      pendingCall().then((c) => alive && setCall(c && (leadId === undefined || c.leadId === leadId) ? c : null));
      return () => {
        alive = false;
      };
      // `version` lets the screen ask for a fresh look after it saved or started a call
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [leadId, version]),
  );

  if (!call) return null;
  return (
    <Card style={{ backgroundColor: colors.warnBg, borderColor: '#fde68a' }}>
      <T bold>Update your last call</T>
      <T small muted>You called {call.name} {when(new Date(call.at).toISOString())}. Save how it went so the next step is not lost.</T>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <View style={{ flex: 1 }}>
          <Btn small title="How did it go?" onPress={() => onUpdate(call)} />
        </View>
        <View style={{ flex: 1 }}>
          <Btn small kind="ghost" title="Dismiss" onPress={() => forgetCall().then(() => setCall(null))} />
        </View>
      </View>
    </Card>
  );
}
