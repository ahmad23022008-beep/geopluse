import { useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Redirect } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Notice } from '@/components/Screen';
import { Brand } from '@/constants/brand';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/providers/useAuth';

export default function LoginScreen() {
  const { session } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  if (session) return <Redirect href="/(tabs)" />;

  const signIn = async () => {
    if (isSubmitting) return;
    setErrorMessage(null);
    setIsSubmitting(true);
    try {
      const { error } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });
      if (error) setErrorMessage(error.message);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Login gagal. Silakan coba lagi.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <View style={styles.brandMark}>
            <Text style={styles.brandIcon}>◉</Text>
          </View>
          <Text style={styles.brandName}>Geo<Text style={styles.brandAccent}>Pulse</Text></Text>
          <Text style={styles.title}>Selamat datang</Text>
          <Text style={styles.subtitle}>Masuk untuk melanjutkan ke presensi karyawan.</Text>

          <View style={styles.form}>
            <Text style={styles.label}>Email</Text>
            <TextInput
              autoCapitalize="none"
              autoComplete="email"
              autoCorrect={false}
              keyboardType="email-address"
              onChangeText={setEmail}
              placeholder="nama@email.com"
              placeholderTextColor={Brand.muted}
              style={styles.input}
              textContentType="emailAddress"
              value={email}
            />
            <Text style={styles.label}>Password</Text>
            <TextInput
              autoCapitalize="none"
              autoComplete="current-password"
              onChangeText={setPassword}
              onSubmitEditing={() => void signIn()}
              placeholder="Masukkan password"
              placeholderTextColor={Brand.muted}
              secureTextEntry
              style={styles.input}
              textContentType="password"
              value={password}
            />
            {errorMessage ? <Notice tone="error">{errorMessage}</Notice> : null}
            <Pressable
              accessibilityRole="button"
              disabled={isSubmitting || !email.trim() || !password}
              onPress={() => void signIn()}
              style={({ pressed }) => [
                styles.submit,
                (isSubmitting || !email.trim() || !password) && styles.disabled,
                pressed && styles.pressed,
              ]}
            >
              {isSubmitting ? <ActivityIndicator color={Brand.accent} /> : null}
              <Text style={styles.submitText}>{isSubmitting ? 'Memproses...' : 'Masuk'}</Text>
            </Pressable>
            <Text style={styles.accountNote}>
              Akun karyawan dibuat oleh admin. Pendaftaran mandiri tidak tersedia.
            </Text>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: Brand.background },
  flex: { flex: 1 },
  content: { flexGrow: 1, justifyContent: 'center', padding: 24, width: '100%', maxWidth: 520, alignSelf: 'center' },
  brandMark: { width: 58, height: 58, alignItems: 'center', justifyContent: 'center', borderRadius: 16, backgroundColor: Brand.ink, alignSelf: 'center', marginBottom: 10 },
  brandIcon: { color: Brand.accent, fontSize: 34, fontWeight: '800' },
  brandName: { color: Brand.ink, textAlign: 'center', fontSize: 24, fontWeight: '800', marginBottom: 34 },
  brandAccent: { color: Brand.primary },
  title: { color: Brand.text, textAlign: 'center', fontSize: 26, fontWeight: '800' },
  subtitle: { color: Brand.muted, textAlign: 'center', fontSize: 14, marginTop: 7, marginBottom: 24 },
  form: { gap: 11, backgroundColor: Brand.surface, borderRadius: 20, borderColor: Brand.border, borderWidth: 1, padding: 20 },
  label: { color: Brand.text, fontSize: 13, fontWeight: '700', marginTop: 3 },
  input: { minHeight: 50, color: Brand.text, fontSize: 15, paddingHorizontal: 14, borderRadius: 12, borderWidth: 1, borderColor: Brand.border, backgroundColor: '#FAFAFC' },
  submit: { minHeight: 50, borderRadius: 12, backgroundColor: Brand.ink, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, marginTop: 4 },
  submitText: { color: Brand.accent, fontSize: 15, fontWeight: '800' },
  disabled: { opacity: 0.5 },
  pressed: { opacity: 0.85 },
  accountNote: { color: Brand.muted, fontSize: 12, lineHeight: 18, textAlign: 'center', marginTop: 5 },
});
