// Attaching proof: the CRM will not move a lead or set a follow-up without a call recording or a proof file.
// Each choice uploads to the lead at once; the server decides whether the file counts.
import {
  AudioModule,
  RecordingPresets,
  setAudioModeAsync,
  useAudioRecorder,
} from 'expo-audio';
import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import { useState } from 'react';
import { Alert, View } from 'react-native';

import { api, errorText, fileForm, type Picked } from '../lib/api';
import { nameWithExt } from '../lib/data';
import { colors } from '../lib/theme';
import { Btn, ErrorBox, T } from './ui';

export default function ProofPicker({ leadId, onAdded, count }: { leadId: number; onAdded: () => void; count: number }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [recording, setRecording] = useState(false);
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);

  const upload = async (file: Picked) => {
    setBusy(true);
    setError('');
    try {
      await api('/api/documents/', { method: 'POST', form: fileForm({ lead: String(leadId), file_name: file.name }, file) });
      onAdded();
    } catch (e) {
      setError(errorText((e as { data?: unknown }).data, (e as Error).message));
    } finally {
      setBusy(false);
    }
  };

  const fromImage = (res: ImagePicker.ImagePickerResult) => {
    if (res.canceled || !res.assets?.length) return;
    const a = res.assets[0];
    const type = a.mimeType || 'image/jpeg';
    upload({ uri: a.uri, type, name: nameWithExt(a.fileName, type, `proof-${Date.now()}`) });
  };

  const camera = async () => {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) return Alert.alert('Camera needed', 'Allow the camera to take a photo of the proof.');
    fromImage(await ImagePicker.launchCameraAsync({ quality: 0.7 }));
  };
  const gallery = async () => fromImage(await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.7 }));

  const file = async () => {
    const res = await DocumentPicker.getDocumentAsync({ type: ['image/*', 'application/pdf', 'audio/*'], copyToCacheDirectory: true });
    if (res.canceled || !res.assets?.length) return;
    const a = res.assets[0];
    const type = a.mimeType || 'application/pdf';
    upload({ uri: a.uri, type, name: nameWithExt(a.name, type, `proof-${Date.now()}`) });
  };

  const toggleVoice = async () => {
    try {
      if (!recording) {
        const perm = await AudioModule.requestRecordingPermissionsAsync();
        if (!perm.granted) return Alert.alert('Microphone needed', 'Allow the microphone to record a voice note.');
        await setAudioModeAsync({ playsInSilentMode: true, allowsRecording: true });
        await recorder.prepareToRecordAsync();
        recorder.record();
        setRecording(true);
      } else {
        await recorder.stop();
        setRecording(false);
        await setAudioModeAsync({ allowsRecording: false });
        if (recorder.uri) await upload({ uri: recorder.uri, type: 'audio/mp4', name: `voice-note-${Date.now()}.m4a` });
      }
    } catch (e) {
      setRecording(false);
      setError((e as Error).message || 'The voice note could not be recorded.');
    }
  };

  return (
    <View style={{ gap: 8, borderWidth: 1, borderColor: colors.border, borderRadius: 10, padding: 12 }}>
      <T bold>Proof</T>
      <T small muted>A call recording, a voice note, a screenshot or a PDF. The server needs one before it moves the lead or saves a follow-up.</T>
      {count > 0 ? <T small color={colors.ok}>✓ {count} proof file{count === 1 ? '' : 's'} added in this form</T> : null}
      <ErrorBox text={error} />
      <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
        <Btn small kind="ghost" title="Take photo" onPress={camera} disabled={busy || recording} />
        <Btn small kind="ghost" title="Gallery" onPress={gallery} disabled={busy || recording} />
        <Btn small kind="ghost" title="File" onPress={file} disabled={busy || recording} />
        <Btn small kind={recording ? 'danger' : 'ghost'} title={recording ? 'Stop and save' : 'Voice note'} onPress={toggleVoice} disabled={busy} />
      </View>
      {busy ? <T small muted>Uploading…</T> : null}
    </View>
  );
}
