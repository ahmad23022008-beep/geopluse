import { CameraView, useCameraPermissions } from 'expo-camera';
import { File } from 'expo-file-system';
import * as Location from 'expo-location';
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  Image,
  Linking,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { Card, Notice, Screen } from '@/components/Screen';
import { PrimaryButton } from '@/components/PrimaryButton';
import { Brand } from '@/constants/brand';
import { submitAttendance, type AttendanceLocation } from '@/services/attendance';
import { getJpegValidationError, MAX_ATTENDANCE_PHOTO_BYTES } from '@/services/attendanceValidation';

const GPS_ACCURACY_DEFAULT_METERS = 20;

async function getFreshLocation(): Promise<AttendanceLocation> {
  const enabled = await Location.hasServicesEnabledAsync();
  if (!enabled) {
    throw new Error('Layanan lokasi perangkat sedang mati. Aktifkan GPS lalu coba lagi.');
  }

  let permission = await Location.getForegroundPermissionsAsync();
  if (!permission.granted && permission.canAskAgain) {
    permission = await Location.requestForegroundPermissionsAsync();
  }
  if (!permission.granted) {
    throw new Error(
      permission.canAskAgain
        ? 'Izin lokasi belum diberikan. Izinkan GeoPulse saat digunakan untuk merekam bukti GPS.'
        : 'Izin lokasi ditolak. Aktifkan izin lokasi GeoPulse melalui pengaturan perangkat.'
    );
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    let position;
    try {
      position = await Promise.race([
        Location.getCurrentPositionAsync({
          accuracy: Location.Accuracy.Balanced,
          mayShowUserSettingsDialog: true,
        }),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => reject(new Error('TIMEOUT')), 8000);
        }),
      ]);
    } catch (err) {
      if (err instanceof Error && err.message === 'TIMEOUT') {
        const lastKnown = await Location.getLastKnownPositionAsync({
          maxAge: 60000,
          requiredAccuracy: 100,
        });
        if (lastKnown) {
          position = lastKnown;
        } else {
          throw new Error('Sinyal GPS lemah atau terlalu lama. Pastikan GPS aktif dan coba pindah ke area terbuka.');
        }
      } else {
        throw err;
      }
    } finally {
      if (timer) clearTimeout(timer);
    }

    const { latitude, longitude, accuracy } = position.coords;
    if (
      !Number.isFinite(latitude) ||
      latitude < -90 ||
      latitude > 90 ||
      !Number.isFinite(longitude) ||
      longitude < -180 ||
      longitude > 180 ||
      !Number.isFinite(accuracy) ||
      accuracy === null ||
      accuracy <= 0
    ) {
      throw new Error('Perangkat belum memberikan koordinat dan akurasi GPS yang valid.');
    }

    return {
      latitude,
      longitude,
      accuracy,
      timestamp: new Date(position.timestamp).toISOString(),
    };
  } catch (error) {
    if (error instanceof Error && (error.message.includes('GPS') || error.message.includes('Sinyal'))) throw error;
    throw new Error('Sinyal GPS lemah atau terlalu lama. Pastikan GPS aktif dan coba pindah ke area terbuka.');
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function validateCapturedPhoto(uri: string): Promise<string | null> {
  const file = new File(uri);
  if (!file.exists || file.size <= 0 || file.size > MAX_ATTENDANCE_PHOTO_BYTES) {
    return 'Ukuran selfie harus lebih dari 0 dan maksimal 5 MB. Ulangi pengambilan foto.';
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  return getJpegValidationError(file.size, bytes.subarray(0, 3));
}

function removeLocalPhoto(uri: string | null): void {
  if (!uri) return;
  try {
    const file = new File(uri);
    if (file.exists) file.delete();
  } catch (error) {
    console.warn('Local selfie cache cleanup failed', error);
  }
}

export default function VerifyGpsScreen() {
  const params = useLocalSearchParams<{ type?: string }>();
  const type = params.type === 'check_out' ? 'check_out' : params.type === 'check_in' ? 'check_in' : null;
  const [cameraPermission, requestCameraPermission] = useCameraPermissions();
  const cameraRef = useRef<CameraView>(null);
  const [location, setLocation] = useState<AttendanceLocation | null>(null);
  const [locationLoading, setLocationLoading] = useState(true);
  const [locationError, setLocationError] = useState<string | null>(null);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraReady, setCameraReady] = useState(false);
  const [photoUri, setPhotoUri] = useState<string | null>(null);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [isCapturing, setIsCapturing] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [appActive, setAppActive] = useState(AppState.currentState === 'active');

  const refreshLocation = useCallback(async () => {
    setLocationLoading(true);
    setLocationError(null);
    try {
      setLocation(await getFreshLocation());
    } catch (error) {
      setLocation(null);
      setLocationError(error instanceof Error ? error.message : 'GPS gagal dibaca.');
    } finally {
      setLocationLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshLocation();
  }, [refreshLocation]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      setAppActive(state === 'active');
      if (state !== 'active') setCameraReady(false);
    });
    return () => subscription.remove();
  }, []);

  const openCamera = async () => {
    setPhotoError(null);
    if (!cameraPermission?.granted) {
      const permission = await requestCameraPermission();
      if (!permission.granted) {
        setPhotoError('Izin kamera diperlukan untuk mengambil selfie presensi.');
        return;
      }
    }
    setPhotoUri(null);
    setCameraReady(false);
    setPhotoError(null);
    setCameraOpen(true);
  };

  const capturePhoto = async () => {
    if (!cameraRef.current || !cameraReady || isCapturing) return;
    setIsCapturing(true);
    setPhotoError(null);
    try {
      const picture = await cameraRef.current.takePictureAsync({
        quality: 0.85,
        exif: false,
      });
      if (!picture?.uri) throw new Error('Kamera tidak menghasilkan file foto.');
      const validationError = await validateCapturedPhoto(picture.uri);
      if (validationError) {
        removeLocalPhoto(picture.uri);
        setPhotoError(validationError);
        return;
      }
      setPhotoUri(picture.uri);
      setCameraOpen(false);
    } catch (error) {
      setPhotoError(error instanceof Error ? error.message : 'Selfie gagal diambil.');
    } finally {
      setIsCapturing(false);
    }
  };

  const cancel = () => {
    setCameraOpen(false);
    removeLocalPhoto(photoUri);
    setPhotoUri(null);
    router.replace('/(tabs)');
  };

  const confirmAttendance = async () => {
    if (!type || !photoUri || isSubmitting) return;
    setIsSubmitting(true);
    setSubmitError(null);
    try {
      const freshLocation = await getFreshLocation();
      setLocation(freshLocation);
      await submitAttendance(type, freshLocation, photoUri);
      removeLocalPhoto(photoUri);
      setPhotoUri(null);
      router.replace('/(tabs)');
    } catch (error) {
      setSubmitError(error instanceof Error ? error.message : 'Presensi gagal dikirim.');
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!type) {
    return (
      <Screen title="Permintaan tidak valid">
        <Notice tone="error">Jenis presensi tidak valid. Kembali ke beranda dan coba lagi.</Notice>
        <PrimaryButton onPress={() => router.replace('/(tabs)')}>Kembali</PrimaryButton>
      </Screen>
    );
  }

  return (
    <Screen
      title={type === 'check_in' ? 'Check-in' : 'Check-out'}
      subtitle="GPS dicatat sebagai bukti lokasi, bukan pembatasan area kantor."
    >
      <Card>
        <View style={styles.sectionHeading}>
          <Text style={styles.sectionTitle}>Lokasi saat presensi</Text>
          <Pressable accessibilityRole="button" onPress={() => void refreshLocation()} disabled={locationLoading}>
            <Text style={styles.refresh}>{locationLoading ? 'Mencari sinyal GPS...' : 'Coba Lagi'}</Text>
          </Pressable>
        </View>
        {locationLoading ? (
          <View style={{ gap: 8, paddingVertical: 8 }}>
            <ActivityIndicator color={Brand.primary} />
            <Text style={{ color: Brand.muted, fontSize: 13, textAlign: 'center' }}>Mencari sinyal GPS...</Text>
          </View>
        ) : null}
        {locationError ? <Notice tone="error">{locationError}</Notice> : null}
        {location ? (
          <View style={styles.locationDetails}>
            <DataRow label="Latitude" value={location.latitude.toFixed(7)} />
            <DataRow label="Longitude" value={location.longitude.toFixed(7)} />
            <DataRow label="Akurasi" value={`±${Math.round(location.accuracy)} meter`} />
            <DataRow
              label="Waktu GPS"
              value={new Date(location.timestamp).toLocaleTimeString('id-ID', {
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
                timeZone: 'Asia/Jakarta',
              }) + ' WIB'}
            />
            {location.accuracy > GPS_ACCURACY_DEFAULT_METERS ? (
              <Notice tone="warning">
                Akurasi GPS lebih rendah dari batas default server ({GPS_ACCURACY_DEFAULT_METERS} m). Server tetap menentukan apakah data diterima; coba lagi di area dengan sinyal lebih baik.
              </Notice>
            ) : (
              <Notice tone="success">Koordinat siap digunakan sebagai bukti presensi.</Notice>
            )}
          </View>
        ) : null}
      </Card>

      <Card>
        <Text style={styles.sectionTitle}>Selfie wajib</Text>
        <Text style={styles.helpText}>
          Ambil foto langsung dengan kamera depan. Foto galeri tidak dapat dipilih. JPEG maksimal 5 MB.
        </Text>

        {cameraOpen && appActive && cameraPermission?.granted ? (
          <View style={styles.cameraContainer}>
            <CameraView
              ref={cameraRef}
              style={styles.camera}
              facing="front"
              animateShutter
              onCameraReady={() => setCameraReady(true)}
              onMountError={({ message }) => {
                setCameraReady(false);
                setPhotoError(`Kamera gagal dibuka: ${message}`);
              }}
            />
            <PrimaryButton
              onPress={() => void capturePhoto()}
              disabled={!cameraReady}
              loading={isCapturing}
            >
              Ambil selfie
            </PrimaryButton>
            <PrimaryButton
              variant="secondary"
              onPress={() => {
                setCameraOpen(false);
                setCameraReady(false);
                setPhotoError(null);
              }}
            >
              Batal
            </PrimaryButton>
          </View>
        ) : null}

        {photoUri && !cameraOpen ? (
          <View style={styles.previewGroup}>
            <Image source={{ uri: photoUri }} style={styles.preview} />
            <Text style={styles.previewLabel}>Periksa foto sebelum dikirim</Text>
            <PrimaryButton onPress={() => void openCamera()} variant="secondary">
              Ambil ulang
            </PrimaryButton>
          </View>
        ) : null}

        {!cameraOpen && !photoUri ? (
          <PrimaryButton onPress={() => void openCamera()} disabled={!location}>
            Buka kamera depan
          </PrimaryButton>
        ) : null}
        {cameraPermission && !cameraPermission.granted && photoError ? (
          !cameraPermission.canAskAgain ? (
            <PrimaryButton onPress={() => void Linking.openSettings()} variant="secondary">
              Buka pengaturan kamera
            </PrimaryButton>
          ) : null
        ) : null}
        {photoError ? <Notice tone="error">{photoError}</Notice> : null}
      </Card>

      {submitError ? <Notice tone="error">{submitError}</Notice> : null}
      <PrimaryButton
        onPress={() => void confirmAttendance()}
        disabled={!photoUri || !location || Boolean(locationError)}
        loading={isSubmitting}
      >
        {isSubmitting ? 'Mengirim presensi...' : 'Konfirmasi & kirim presensi'}
      </PrimaryButton>
      {submitError ? (
        <PrimaryButton onPress={() => void confirmAttendance()} disabled={!photoUri} variant="secondary">
          Coba kirim lagi
        </PrimaryButton>
      ) : null}
      <PrimaryButton onPress={cancel} disabled={isSubmitting} variant="secondary">
        Batalkan presensi
      </PrimaryButton>
    </Screen>
  );
}

function DataRow({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.dataRow}>
      <Text style={styles.dataLabel}>{label}</Text>
      <Text style={styles.dataValue}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  sectionHeading: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  sectionTitle: { color: Brand.ink, fontSize: 16, fontWeight: '800' },
  refresh: { color: Brand.primary, fontSize: 12, fontWeight: '700' },
  locationDetails: { gap: 8 },
  dataRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 10 },
  dataLabel: { color: Brand.muted, fontSize: 13 },
  dataValue: { color: Brand.text, fontSize: 13, fontWeight: '700', textAlign: 'right', flexShrink: 1 },
  helpText: { color: Brand.muted, fontSize: 13, lineHeight: 19 },
  cameraContainer: { gap: 10 },
  camera: { height: 330, borderRadius: 16, overflow: 'hidden', backgroundColor: '#11131F' },
  previewGroup: { gap: 10 },
  preview: { width: '100%', height: 300, borderRadius: 16, backgroundColor: '#E4E5EE' },
  previewLabel: { color: Brand.text, textAlign: 'center', fontSize: 13, fontWeight: '700' },
});
