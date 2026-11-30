import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, AppState, Pressable, StyleSheet, Text, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';

import { Card, Notice, Screen } from '@/components/Screen';
import { PrimaryButton } from '@/components/PrimaryButton';
import { Brand } from '@/constants/brand';
import { useAuth } from '@/providers/useAuth';
import {
  getAttendanceHistory,
  getTodayAttendance,
  type AttendanceRecord,
  type TodayAttendance,
} from '@/services/attendance';

function formatTime(value: string | null): string {
  if (!value) return 'Belum tercatat';
  return new Date(value).toLocaleTimeString('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Jakarta',
  }) + ' WIB';
}

function attendanceState(today: TodayAttendance): string {
  if (today.checkOut) return 'Presensi hari ini selesai';
  if (today.checkIn) return 'Karyawan sudah check-in';
  return 'Belum ada presensi hari ini';
}

export default function DashboardScreen() {
  const { profile } = useAuth();
  const [today, setToday] = useState<TodayAttendance>({ checkIn: null, checkOut: null });
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const refresh = useCallback(async (showSpinner = true) => {
    if (showSpinner) setIsRefreshing(true);
    setErrorMessage(null);
    try {
      const records: AttendanceRecord[] = await getAttendanceHistory();
      setToday(getTodayAttendance(records));
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Status presensi gagal dimuat.');
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  }, []);

  useFocusEffect(useCallback(() => {
    void refresh(false);
    return undefined;
  }, [refresh]));

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refresh(false);
    });
    return () => subscription.remove();
  }, [refresh]);

  const openAttendance = (type: 'check_in' | 'check_out') => {
    router.push({ pathname: '/verify-gps', params: { type } });
  };

  return (
    <Screen
      title={`Halo, ${profile?.full_name.split(' ')[0] ?? 'Karyawan'}`}
      subtitle={new Date().toLocaleDateString('id-ID', {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        year: 'numeric',
        timeZone: 'Asia/Jakarta',
      })}
      right={
        <Pressable accessibilityRole="button" onPress={() => void refresh()}>
          <Text style={styles.refreshText}>{isRefreshing ? 'Memuat…' : 'Muat ulang'}</Text>
        </Pressable>
      }
    >
      <Card>
        <View style={styles.statusHeader}>
          <Text style={styles.eyebrow}>STATUS HARI INI</Text>
          <View style={[styles.statusDot, today.checkOut ? styles.dotDone : today.checkIn ? styles.dotWorking : styles.dotIdle]} />
        </View>
        <Text style={styles.statusTitle}>{attendanceState(today)}</Text>
        <Text style={styles.statusHint}>
          Presensi dapat dilakukan dari lokasi mana pun. GPS dicatat sebagai bukti lokasi.
        </Text>
        {isLoading ? <ActivityIndicator color={Brand.primary} /> : null}
        {errorMessage ? <Notice tone="error">{errorMessage}</Notice> : null}
        {!isLoading && !errorMessage ? (
          <View style={styles.times}>
            <TimeRow label="Check-in" value={formatTime(today.checkIn?.checked_at ?? null)} />
            <TimeRow label="Check-out" value={formatTime(today.checkOut?.checked_at ?? null)} />
          </View>
        ) : null}
      </Card>

      <Card>
        <Text style={styles.sectionTitle}>Presensi karyawan</Text>
        <Text style={styles.statusHint}>Ambil GPS terbaru dan selfie langsung dari kamera perangkat.</Text>
        <PrimaryButton
          disabled={isLoading || Boolean(errorMessage) || Boolean(today.checkIn)}
          onPress={() => openAttendance('check_in')}
        >
          {today.checkIn ? 'Check-in sudah tercatat' : 'Check-in'}
        </PrimaryButton>
        <PrimaryButton
          disabled={isLoading || Boolean(errorMessage) || !today.checkIn || Boolean(today.checkOut)}
          onPress={() => openAttendance('check_out')}
          variant="secondary"
        >
          {today.checkOut ? 'Check-out sudah tercatat' : 'Check-out'}
        </PrimaryButton>
        {errorMessage ? (
          <PrimaryButton onPress={() => void refresh()} variant="secondary">
            Coba lagi
          </PrimaryButton>
        ) : null}
      </Card>

      <Card>
        <Text style={styles.sectionTitle}>Identitas karyawan</Text>
        <Text style={styles.employeeName}>{profile?.full_name}</Text>
        <Text style={styles.employeeMeta}>{profile?.employee_id} · {profile?.department}</Text>
        <Text style={styles.employeeMeta}>{profile?.position}</Text>
      </Card>
    </Screen>
  );
}

function TimeRow({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.timeRow}>
      <Text style={styles.timeLabel}>{label}</Text>
      <Text style={styles.timeValue}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  refreshText: { color: Brand.primary, fontSize: 13, fontWeight: '700' },
  statusHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  eyebrow: { color: Brand.muted, fontSize: 11, fontWeight: '800', letterSpacing: 1 },
  statusDot: { width: 10, height: 10, borderRadius: 6 },
  dotDone: { backgroundColor: Brand.success },
  dotWorking: { backgroundColor: Brand.primary },
  dotIdle: { backgroundColor: '#B3B7C7' },
  statusTitle: { color: Brand.ink, fontSize: 20, fontWeight: '800' },
  statusHint: { color: Brand.muted, fontSize: 13, lineHeight: 19 },
  times: { gap: 10, paddingTop: 4 },
  timeRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  timeLabel: { color: Brand.muted, fontSize: 13 },
  timeValue: { color: Brand.text, fontSize: 13, fontWeight: '700' },
  sectionTitle: { color: Brand.ink, fontSize: 16, fontWeight: '800' },
  employeeName: { color: Brand.text, fontSize: 16, fontWeight: '700' },
  employeeMeta: { color: Brand.muted, fontSize: 13 },
});
