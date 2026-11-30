import { Stack, router, useSegments } from 'expo-router';
import { useEffect } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Notice } from '@/components/Screen';
import { PrimaryButton } from '@/components/PrimaryButton';
import { Brand } from '@/constants/brand';
import { AuthProvider } from '@/providers/AuthProvider';
import { useAuth } from '@/providers/useAuth';

function LoadingView() {
  return (
    <View style={styles.center}>
      <ActivityIndicator size="large" color={Brand.primary} />
      <Text style={styles.loadingText}>Memuat GeoPulse...</Text>
    </View>
  );
}

function RootNavigator() {
  const { session, profile, authReady, profileLoading, profileError, refreshProfile, signOut } = useAuth();
  const segments = useSegments();
  const firstSegment = segments[0];

  useEffect(() => {
    if (!authReady || profileLoading || profileError) return;
    if (!session && firstSegment !== 'login') {
      router.replace('/login');
    } else if (session && (firstSegment === 'login' || firstSegment === 'index')) {
      router.replace('/(tabs)');
    }
  }, [authReady, firstSegment, profileError, profileLoading, session]);

  if (!authReady || (session && profileLoading)) return <LoadingView />;

  if (session && profileError) {
    return (
      <SafeAreaView style={styles.errorPage}>
        <Notice tone="error">{profileError}</Notice>
        <PrimaryButton onPress={() => void refreshProfile()}>Coba Muat Profil Lagi</PrimaryButton>
        <PrimaryButton
          variant="secondary"
          onPress={() => void signOut().catch((error: unknown) => {
            console.error(error);
          })}
        >
          Keluar
        </PrimaryButton>
      </SafeAreaView>
    );
  }

  if (session && profile?.role === 'admin') {
    return (
      <SafeAreaView style={styles.errorPage}>
        <Text style={styles.restrictedTitle}>Aplikasi karyawan</Text>
        <Text style={styles.restrictedText}>
          Akun admin tidak dapat menggunakan aplikasi presensi karyawan. Gunakan aplikasi Desktop Admin.
        </Text>
        <PrimaryButton
          onPress={() => void signOut().catch((error: unknown) => {
            console.error(error);
          })}
        >
          Keluar
        </PrimaryButton>
      </SafeAreaView>
    );
  }

  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: Brand.background } }}>
      <Stack.Screen name="index" />
      <Stack.Screen name="login" />
      <Stack.Screen name="(tabs)" />
      <Stack.Screen
        name="verify-gps"
        options={{ headerShown: true, title: 'Verifikasi GPS & Selfie', presentation: 'card' }}
      />
    </Stack>
  );
}

export default function RootLayout() {
  return (
    <AuthProvider>
      <RootNavigator />
    </AuthProvider>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, backgroundColor: Brand.background },
  loadingText: { color: Brand.muted, fontSize: 14 },
  errorPage: { flex: 1, justifyContent: 'center', padding: 22, gap: 14, backgroundColor: Brand.background },
  restrictedTitle: { color: Brand.ink, fontSize: 24, fontWeight: '800', textAlign: 'center' },
  restrictedText: { color: Brand.muted, fontSize: 15, lineHeight: 22, textAlign: 'center' },
});
