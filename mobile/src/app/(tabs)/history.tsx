import { useCallback, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useFocusEffect } from 'expo-router';

import { Card, Notice, Screen } from '@/components/Screen';
import { Brand } from '@/constants/brand';
import { getAttendanceHistory, type AttendanceRecord } from '@/services/attendance';

function formatDate(value: string): string {
  const date = new Date(`${value}T12:00:00.000Z`);
  return date.toLocaleDateString('id-ID', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'Asia/Jakarta',
  });
}

function formatTime(value: string): string {
  return new Date(value).toLocaleTimeString('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Jakarta',
  }) + ' WIB';
}

export default function HistoryScreen() {
  const [records, setRecords] = useState<AttendanceRecord[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setErrorMessage(null);
    try {
      setRecords(await getAttendanceHistory());
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Riwayat gagal dimuat.');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useFocusEffect(useCallback(() => {
    void refresh();
    return undefined;
  }, [refresh]));

  return (
    <Screen title="Riwayat presensi" subtitle="Catatan presensi dari server" scroll={false}>
      {errorMessage ? (
        <Notice tone="error">{errorMessage}</Notice>
      ) : null}
      {isLoading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color={Brand.primary} />
          <Text style={styles.muted}>Memuat riwayat...</Text>
        </View>
      ) : null}
      {!isLoading && !errorMessage && records.length === 0 ? (
        <Card>
          <Text style={styles.emptyTitle}>Belum ada riwayat</Text>
          <Text style={styles.muted}>Presensi yang berhasil akan tampil di sini.</Text>
        </Card>
      ) : null}
      {!isLoading && !errorMessage && records.length > 0 ? (
        <ScrollView
          contentContainerStyle={styles.list}
          refreshControl={
            <RefreshControl
              refreshing={isLoading}
              onRefresh={() => void refresh()}
              tintColor={Brand.primary}
            />
          }
        >
          {records.map((record) => (
            <Card key={record.id}>
              <View style={styles.recordHeader}>
                <View style={styles.recordTitleGroup}>
                  <Text style={styles.recordTitle}>
                    {record.type === 'check_in' ? 'Check-in' : 'Check-out'}
                  </Text>
                  <Text style={styles.date}>{formatDate(record.attendance_date)}</Text>
                </View>
                <Text style={styles.verified}>Terverifikasi</Text>
              </View>
              <Text style={styles.recordValue}>{formatTime(record.checked_at)}</Text>
              {record.latitude !== null && record.longitude !== null ? (
                <View style={styles.location}>
                  <Text style={styles.locationLabel}>Lokasi GPS</Text>
                  <Text style={styles.locationValue}>
                    {record.latitude.toFixed(6)}, {record.longitude.toFixed(6)}
                  </Text>
                  {record.gps_accuracy_m !== null ? (
                    <Text style={styles.locationLabel}>Akurasi ±{Math.round(record.gps_accuracy_m)} m</Text>
                  ) : null}
                </View>
              ) : null}
              {record.photo_url ? (
                <View style={styles.photoGroup}>
                  <Text style={styles.locationLabel}>Selfie bukti (tautan privat sementara)</Text>
                  <Image source={{ uri: record.photo_url }} style={styles.photo} />
                </View>
              ) : (
                <Text style={styles.muted}>Tidak ada foto bukti pada catatan ini.</Text>
              )}
            </Card>
          ))}
        </ScrollView>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  center: { alignItems: 'center', justifyContent: 'center', gap: 12, paddingVertical: 36 },
  list: { gap: 14, paddingBottom: 8 },
  emptyTitle: { color: Brand.ink, fontSize: 17, fontWeight: '800' },
  muted: { color: Brand.muted, fontSize: 13, lineHeight: 19 },
  recordHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 },
  recordTitleGroup: { flex: 1, gap: 4 },
  recordTitle: { color: Brand.ink, fontSize: 16, fontWeight: '800' },
  date: { color: Brand.muted, fontSize: 12 },
  verified: { color: Brand.success, backgroundColor: Brand.successSoft, overflow: 'hidden', borderRadius: 20, paddingHorizontal: 9, paddingVertical: 5, fontSize: 11, fontWeight: '700' },
  recordValue: { color: Brand.text, fontSize: 14, fontWeight: '700' },
  location: { borderTopWidth: 1, borderTopColor: Brand.border, paddingTop: 10, gap: 3 },
  locationLabel: { color: Brand.muted, fontSize: 12 },
  locationValue: { color: Brand.text, fontSize: 13, fontWeight: '600' },
  photoGroup: { gap: 8 },
  photo: { width: '100%', height: 190, borderRadius: 12, backgroundColor: Brand.background },
});
