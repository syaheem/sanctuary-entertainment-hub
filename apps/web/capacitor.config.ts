import type { CapacitorConfig } from '@capacitor/cli'

const config: CapacitorConfig = {
  appId: 'com.sanctuary.entertainmenthub',
  appName: 'Sanctuary Hub',
  webDir: 'dist',
  android: {
    allowMixedContent: true,
    backgroundColor: '#07080a',
  },
}

export default config
