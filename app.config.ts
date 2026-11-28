import type { ConfigContext, ExpoConfig } from 'expo/config';

// app.json holds the config. This adds only the EAS project ID, which ties the project to an Expo
// account and so is not committed. Set EAS_PROJECT_ID on your machine and in the EAS environment
// variables. `owner` is not set: EAS CLI uses the signed-in account.
// https://docs.expo.dev/workflow/configuration/
export default ({ config }: ConfigContext): Partial<ExpoConfig> => {
  // The value is checked here, not trusted by its type
  const projectId: unknown = process.env['EAS_PROJECT_ID'];
  if (typeof projectId !== 'string' || projectId === '') return config;
  const eas = config.extra?.['eas'] as Record<string, unknown> | undefined;
  return { ...config, extra: { ...config.extra, eas: { ...eas, projectId } } };
};
