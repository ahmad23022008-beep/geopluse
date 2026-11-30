import { Alert, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';

import { Card, Screen } from '@/components/Screen';
import { PrimaryButton } from '@/components/PrimaryButton';
import { Brand } from '@/constants/brand';
import { useAuth } from '@/providers/useAuth';

export default function ProfileScreen() {
  const { profile, signOut } = useAuth();

  const confirmSignOut = () => {
    Alert.alert('Keluar dari GeoPulse?', 'Sesi login pada perangkat ini akan diakhiri.', [
      { text: 'Batal', style: 'cancel' },
      {
        text: 'Keluar',
        style: 'destructive',
        onPress: () => {
          void signOut().then(() => router.replace('/login')).catch((error: unknown) => {
            Alert.alert('Logout gagal', error instanceof Error ? error.message : 'Silakan coba lagi.');
          });
        },
      },
    ]);
  };

  return (
    <Screen title="Profil karyawan" subtitle="Informasi akun GeoPulse">
      <Card>
        <View style={styles.avatar}>
          <Text style={styles.avatarText}>
            {profile?.full_name.split(/\s+/).slice(0, 2).map((part) => part[0]).join('').toUpperCase() ?? 'GP'}
          </Text>
        </View>
        <Text style={styles.name}>{profile?.full_name}</Text>
        <Text style={styles.meta}>{profile?.position} · {profile?.department}</Text>
      </Card>
      <Card>
        <ProfileRow label="ID karyawan" value={profile?.employee_id ?? '-'} />
        <ProfileRow label="Email" value={profile?.email ?? '-'} />
        <ProfileRow label="Telepon" value={profile?.phone ?? 'Belum diisi'} />
        <ProfileRow label="Status akun" value={profile?.is_active ? 'Aktif' : 'Tidak aktif'} />
        <ProfileRow label="Lokasi kerja" value={profile?.office_location || 'Tidak tersedia'} />
      </Card>
      <Card>
        <Text style={styles.privacyTitle}>Privasi lokasi</Text>
        <Text style={styles.meta}>
          Aplikasi hanya meminta lokasi saat proses presensi. Lokasi tidak dilacak di background.
        </Text>
      </Card>
      <PrimaryButton onPress={confirmSignOut} variant="secondary">
        Keluar
      </PrimaryButton>
    </Screen>
  );
}

function ProfileRow({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.row}>
      <Text style={styles.label}>{label}</Text>
      <Text style={styles.value}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  avatar: { width: 68, height: 68, borderRadius: 22, backgroundColor: Brand.primarySoft, alignItems: 'center', justifyContent: 'center', alignSelf: 'center' },
  avatarText: { color: Brand.primary, fontSize: 22, fontWeight: '800' },
  name: { color: Brand.ink, fontSize: 19, textAlign: 'center', fontWeight: '800' },
  meta: { color: Brand.muted, fontSize: 13, lineHeight: 19, textAlign: 'center' },
  row: { gap: 4, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: Brand.border },
  label: { color: Brand.muted, fontSize: 12 },
  value: { color: Brand.text, fontSize: 14, fontWeight: '600' },
  privacyTitle: { color: Brand.ink, fontSize: 15, fontWeight: '800' },
});
