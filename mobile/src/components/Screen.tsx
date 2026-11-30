import type { PropsWithChildren, ReactNode } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Brand } from '@/constants/brand';

interface ScreenProps extends PropsWithChildren {
  title?: string;
  subtitle?: string;
  right?: ReactNode;
  scroll?: boolean;
}

export function Screen({ title, subtitle, right, scroll = true, children }: ScreenProps) {
  const content = (
    <View style={styles.content}>
      {(title || subtitle || right) && (
        <View style={styles.heading}>
          <View style={styles.headingText}>
            {title ? <Text style={styles.title}>{title}</Text> : null}
            {subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}
          </View>
          {right}
        </View>
      )}
      {children}
    </View>
  );

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right']}>
      {scroll ? (
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
        >
          {content}
        </ScrollView>
      ) : (
        content
      )}
    </SafeAreaView>
  );
}

export function Card({ children }: PropsWithChildren) {
  return <View style={styles.card}>{children}</View>;
}

export function Notice({
  children,
  tone = 'info',
}: PropsWithChildren<{ tone?: 'info' | 'warning' | 'error' | 'success' }>) {
  const toneStyle = {
    info: styles.noticeInfo,
    warning: styles.noticeWarning,
    error: styles.noticeError,
    success: styles.noticeSuccess,
  }[tone];
  const textStyle = {
    info: styles.noticeInfoText,
    warning: styles.noticeWarningText,
    error: styles.noticeErrorText,
    success: styles.noticeSuccessText,
  }[tone];
  return (
    <View style={[styles.notice, toneStyle]}>
      <Text style={[styles.noticeText, textStyle]}>{children}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: Brand.background },
  scrollContent: { flexGrow: 1 },
  content: { flex: 1, width: '100%', maxWidth: 720, alignSelf: 'center', padding: 20, gap: 16 },
  heading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 2 },
  headingText: { flex: 1, gap: 4 },
  title: { color: Brand.text, fontSize: 24, lineHeight: 30, fontWeight: '800' },
  subtitle: { color: Brand.muted, fontSize: 14, lineHeight: 20 },
  card: { backgroundColor: Brand.surface, borderRadius: 18, borderWidth: 1, borderColor: Brand.border, padding: 18, gap: 12 },
  notice: { borderRadius: 12, borderWidth: 1, paddingHorizontal: 13, paddingVertical: 11 },
  noticeInfo: { backgroundColor: Brand.primarySoft, borderColor: '#D9D7F3' },
  noticeWarning: { backgroundColor: Brand.warningSoft, borderColor: '#F4D99E' },
  noticeError: { backgroundColor: Brand.dangerSoft, borderColor: '#F4CDD4' },
  noticeSuccess: { backgroundColor: Brand.successSoft, borderColor: '#C6E8D8' },
  noticeText: { fontSize: 13, lineHeight: 19 },
  noticeInfoText: { color: Brand.primary },
  noticeWarningText: { color: Brand.warning },
  noticeErrorText: { color: Brand.danger },
  noticeSuccessText: { color: Brand.success },
});
