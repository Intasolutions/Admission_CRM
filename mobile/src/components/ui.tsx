import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextInputProps,
  type ViewStyle,
} from 'react-native';

import { errorText } from '../lib/api';
import { colors, space } from '../lib/theme';

/** Load something when the screen opens and every time it comes back into view; pull down to reload. */
export function useLoad<T>(fn: () => Promise<T>, key = '') {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const fnRef = useRef(fn);
  useEffect(() => {
    fnRef.current = fn;
  });

  const run = useCallback(async (pull = false) => {
    if (pull) setRefreshing(true);
    try {
      setData(await fnRef.current());
      setError('');
    } catch (e) {
      setError(errorText((e as { data?: unknown }).data, (e as Error).message));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  useFocusEffect(
    useCallback(() => {
      run();
    }, [run]),
  );
  return { data, error, loading, refreshing, reload: () => run(true), silentReload: () => run(false), setData };
}

export function Screen({ children, onRefresh, refreshing, padded = true }: { children: ReactNode; onRefresh?: () => void; refreshing?: boolean; padded?: boolean }) {
  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: colors.bg }}
      contentContainerStyle={{ padding: padded ? space.lg : 0, gap: space.md, paddingBottom: 40 }}
      keyboardShouldPersistTaps="handled"
      refreshControl={onRefresh ? <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} /> : undefined}
    >
      {children}
    </ScrollView>
  );
}

export function Card({ children, style, onPress }: { children: ReactNode; style?: ViewStyle; onPress?: () => void }) {
  const body = <View style={[styles.card, style]}>{children}</View>;
  return onPress ? <Pressable onPress={onPress} android_ripple={{ color: '#e2e8f0' }}>{body}</Pressable> : body;
}

export function H({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
      <Text style={styles.h}>{children}</Text>
      {right}
    </View>
  );
}

export function T({ children, muted, bold, small, color, style }: { children: ReactNode; muted?: boolean; bold?: boolean; small?: boolean; color?: string; style?: object }) {
  return (
    <Text style={[{ color: color || (muted ? colors.muted : colors.text), fontSize: small ? 13 : 15, fontWeight: bold ? '700' : '400' }, style]}>{children}</Text>
  );
}

export function Btn({ title, onPress, kind = 'primary', busy, disabled, small }: { title: string; onPress: () => void; kind?: 'primary' | 'ghost' | 'danger'; busy?: boolean; disabled?: boolean; small?: boolean }) {
  const bg = kind === 'primary' ? colors.primary : kind === 'danger' ? colors.danger : 'transparent';
  const fg = kind === 'ghost' ? colors.primary : colors.primaryText;
  return (
    <Pressable
      onPress={onPress}
      disabled={busy || disabled}
      style={[styles.btn, { backgroundColor: bg, opacity: busy || disabled ? 0.55 : 1, paddingVertical: small ? 8 : 13 }, kind === 'ghost' && { borderWidth: 1, borderColor: colors.primary }]}
    >
      {busy ? <ActivityIndicator color={fg} /> : <Text style={{ color: fg, fontWeight: '700', fontSize: small ? 14 : 16 }}>{title}</Text>}
    </Pressable>
  );
}

export function Pill({ text, tone = 'neutral' }: { text: string; tone?: 'neutral' | 'warn' | 'danger' | 'ok' | 'info' }) {
  const map = {
    neutral: [colors.border, colors.muted],
    warn: [colors.warnBg, colors.warn],
    danger: [colors.dangerBg, colors.danger],
    ok: [colors.okBg, colors.ok],
    info: ['#dbeafe', colors.primary],
  } as const;
  const [bg, fg] = map[tone];
  return (
    <View style={{ backgroundColor: bg, paddingHorizontal: 8, paddingVertical: 2, borderRadius: 10, alignSelf: 'flex-start' }}>
      <Text style={{ color: fg, fontSize: 12, fontWeight: '600' }}>{text}</Text>
    </View>
  );
}

export function ErrorBox({ text }: { text: string }) {
  if (!text) return null;
  return (
    <View style={{ backgroundColor: colors.dangerBg, borderRadius: 8, padding: space.md }}>
      <Text style={{ color: colors.danger }}>{text}</Text>
    </View>
  );
}

export function Empty({ text }: { text: string }) {
  return (
    <View style={{ padding: space.xl, alignItems: 'center' }}>
      <Text style={{ color: colors.muted, textAlign: 'center' }}>{text}</Text>
    </View>
  );
}

export function Loading() {
  return (
    <View style={{ padding: 40, alignItems: 'center' }}>
      <ActivityIndicator color={colors.primary} />
    </View>
  );
}

export function Bar({ percent, tone }: { percent: number; tone?: string }) {
  const color = tone || (percent >= 100 ? colors.ok : percent >= 50 ? colors.primary : colors.warn);
  return (
    <View style={{ height: 8, backgroundColor: colors.border, borderRadius: 4, overflow: 'hidden' }}>
      <View style={{ width: `${Math.max(2, Math.min(100, percent))}%`, height: 8, backgroundColor: color }} />
    </View>
  );
}

/** A row of choices; tap one to pick it. */
export function Chips<TV>({ items, value, onPick }: { items: { label: string; value: TV }[]; value: TV | null; onPick: (v: TV) => void }) {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
      {items.map((i) => {
        const on = i.value === value;
        return (
          <Pressable key={i.label} onPress={() => onPick(i.value)} style={{ paddingHorizontal: 12, paddingVertical: 8, borderRadius: 18, backgroundColor: on ? colors.primary : colors.border }}>
            <Text style={{ color: on ? '#fff' : colors.text, fontWeight: '600' }}>{i.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function Field({ label, ...props }: TextInputProps & { label: string }) {
  return (
    <View style={{ gap: 4 }}>
      <Text style={{ color: colors.muted, fontSize: 13, fontWeight: '600' }}>{label}</Text>
      <TextInput placeholderTextColor="#94a3b8" {...props} style={[styles.input, props.multiline && { minHeight: 80, textAlignVertical: 'top' }, props.style]} />
    </View>
  );
}

/** A bottom sheet for short forms (move stage, log a call, ...). */
export function Sheet({ visible, title, onClose, children }: { visible: boolean; title: string; onClose: () => void; children: ReactNode }) {
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: '#0008' }}>
        <Pressable style={{ flex: 1 }} onPress={onClose} />
        <View style={styles.sheet}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: space.md }}>
            <Text style={[styles.h, { flex: 1 }]}>{title}</Text>
            <Pressable onPress={onClose} hitSlop={12}>
              <Text style={{ color: colors.muted, fontSize: 22 }}>×</Text>
            </Pressable>
          </View>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: space.md, paddingBottom: space.lg }}>
            {children}
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: colors.card, borderRadius: 12, padding: space.lg, gap: space.sm, borderWidth: 1, borderColor: colors.border },
  h: { fontSize: 17, fontWeight: '700', color: colors.text },
  btn: { borderRadius: 10, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16 },
  input: { borderWidth: 1, borderColor: colors.border, borderRadius: 8, padding: 10, fontSize: 16, backgroundColor: '#fff', color: colors.text },
  sheet: { backgroundColor: colors.card, borderTopLeftRadius: 18, borderTopRightRadius: 18, padding: space.lg, maxHeight: '88%' },
});
