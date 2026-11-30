import { Redirect } from 'expo-router';

import { useAuth } from '@/providers/useAuth';
import { Brand } from '@/constants/brand';
import { ActivityIndicator, View } from 'react-native';

export default function IndexRoute() {
  const { session, authReady } = useAuth();
  if (!authReady) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: Brand.background }}>
        <ActivityIndicator color={Brand.primary} />
      </View>
    );
  }
  return <Redirect href={session ? '/(tabs)' : '/login'} />;
}
