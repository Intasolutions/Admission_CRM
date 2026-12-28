// Setting up call recordings: the phone's own recorder makes them; the app only picks them up from its folder.
import { useState } from 'react';

import { Btn, Card, ErrorBox, H, Screen, T, useLoad } from '../components/ui';
import { allowCallLog, available, chooseFolder, forgetFolder, latestRecordings, recordingFolder } from '../lib/calls';

export default function RecordingSetup() {
  const { data, error, silentReload } = useLoad(async () => ({
    folder: await recordingFolder(),
    calls: await allowCallLog(false),
    files: await latestRecordings().catch(() => []),
  }));
  const [agreed, setAgreed] = useState(false);

  if (!available) return <Screen><T>Call recordings need the installed version of the app (not Expo Go). See the read-me of the app.</T></Screen>;
  return (
    <Screen>
      <ErrorBox text={error} />
      <Card style={{ borderColor: '#f59e0b' }}>
        <H>Tell the caller</H>
        <T>Recording a call without the other person knowing can be against the law. Use a recorder that announces itself, or say at the start that the call is recorded. A recording is saved to the lead, where your team can play it.</T>
      </Card>
      <Card>
        <H>1. Turn on automatic call recording</H>
        <T>Open the Phone app, then Settings, then Call recording, and turn on recording for calls. Not every phone has it.</T>
      </Card>
      <Card>
        <H>2. Allow the call log</H>
        <T>{data?.calls ? '✓ Allowed' : 'Needed to know which recording belongs to which call.'}</T>
        {data?.calls ? null : <Btn title="Allow" onPress={async () => { await allowCallLog(true); silentReload(); }} />}
      </Card>
      <Card>
        <H>3. Choose the recordings folder</H>
        {data?.folder ? (
          <>
            <T>✓ A folder is chosen.</T>
            <Btn kind="ghost" title="Stop sending recordings" onPress={async () => { await forgetFolder(); silentReload(); }} />
          </>
        ) : (
          <>
            <Btn kind={agreed ? 'primary' : 'ghost'} title={agreed ? '✓ I will tell callers' : 'I will tell callers that calls are recorded'} onPress={() => setAgreed(!agreed)} />
            <Btn title="Choose the folder" disabled={!agreed} onPress={async () => { await chooseFolder(); silentReload(); }} />
          </>
        )}
      </Card>
      {data?.folder ? (
        <Card>
          <H>Check it works</H>
          <T muted small>Make a short test call, then come back. Only mp3, m4a, wav and ogg files can be sent.</T>
          {data.files.length ? data.files.map((f) => <T key={f.uri} small>{f.name}</T>) : <T>No recording found in this folder yet.</T>}
          <Btn kind="ghost" title="Look again" onPress={silentReload} />
        </Card>
      ) : null}
    </Screen>
  );
}
