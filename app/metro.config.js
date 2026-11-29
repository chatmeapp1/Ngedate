const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

// react-native-agora hanya ada di Android. Di web (pratinjau/uji browser) modul ini dikosongkan;
// agoraLive.tsx sudah menangani modul yang tidak ada lewat hasAgora().
const upstream = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, name, platform) => {
  if (platform === 'web' && name === 'react-native-agora') return { type: 'empty' };
  return upstream ? upstream(context, name, platform) : context.resolveRequest(context, name, platform);
};

module.exports = config;
