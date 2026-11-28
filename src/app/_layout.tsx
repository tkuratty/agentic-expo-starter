import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';

// The header title of the first screen. `npm run init` replaces it with the app's name.
const TITLE = 'Starter';

export default function RootLayout() {
  return (
    <>
      <Stack>
        <Stack.Screen name="index" options={{ title: TITLE }} />
      </Stack>
      <StatusBar style="auto" />
    </>
  );
}
