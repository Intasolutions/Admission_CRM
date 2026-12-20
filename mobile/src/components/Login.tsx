import { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, Text, View } from 'react-native';

import { cleanServer, getServer, setServer } from '../lib/api';
import { useAuth } from '../lib/auth';
import { colors, space } from '../lib/theme';
import { Btn, ErrorBox, Field } from './ui';

export default function Login() {
  const { login } = useAuth();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [server, setServerText] = useState(getServer());
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setError('');
    if (!username.trim() || !password) return setError('Enter your username and password.');
    setBusy(true);
    try {
      await setServer(server);
      setServerText(cleanServer(server));
      await login(username, password);
    } catch (e) {
      const err = e as { status?: number; message: string };
      setError(err.status === 401 ? 'Wrong username or password.' : err.status === 429 ? 'Too many tries. Wait a minute and try again.' : err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', padding: space.xl, gap: space.lg }} keyboardShouldPersistTaps="handled">
        <View style={{ alignItems: 'center', gap: 4 }}>
          <Text style={{ fontSize: 28, fontWeight: '800', color: colors.primary }}>Admissions Sales</Text>
          <Text style={{ color: colors.muted }}>Sign in with your CRM login</Text>
        </View>
        <Field label="Username" value={username} onChangeText={setUsername} autoCapitalize="none" autoCorrect={false} textContentType="username" />
        <Field label="Password" value={password} onChangeText={setPassword} secureTextEntry autoCapitalize="none" textContentType="password" onSubmitEditing={submit} />
        <Field label="Server address" value={server} onChangeText={setServerText} autoCapitalize="none" autoCorrect={false} keyboardType="url" />
        <ErrorBox text={error} />
        <Btn title="Sign in" onPress={submit} busy={busy} />
        <Text style={{ color: colors.muted, fontSize: 12, textAlign: 'center' }}>
          The server address is where your CRM runs, for example http://192.168.1.10:8001 on the office Wi-Fi or the https address of the hosted CRM.
        </Text>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
