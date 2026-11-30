import type { PropsWithChildren } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { Brand } from '@/constants/brand';

interface PrimaryButtonProps extends PropsWithChildren {
  onPress: () => void;
  disabled?: boolean;
  loading?: boolean;
  variant?: 'primary' | 'secondary' | 'danger';
}

export function PrimaryButton({
  children,
  onPress,
  disabled = false,
  loading = false,
  variant = 'primary',
}: PrimaryButtonProps) {
  const buttonStyle = {
    primary: styles.primary,
    secondary: styles.secondary,
    danger: styles.danger,
  }[variant];
  const labelStyle = {
    primary: styles.primaryLabel,
    secondary: styles.secondaryLabel,
    danger: styles.dangerLabel,
  }[variant];

  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled || loading}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        buttonStyle,
        (disabled || loading) && styles.disabled,
        pressed && !disabled && !loading && styles.pressed,
      ]}
    >
      {loading ? <ActivityIndicator color={variant === 'primary' ? Brand.accent : Brand.primary} /> : null}
      <Text style={[styles.label, labelStyle]}>{children}</Text>
    </Pressable>
  );
}

export function FieldLabel({ children }: PropsWithChildren) {
  return (
    <View style={styles.fieldLabel}>
      <Text style={styles.fieldLabelText}>{children}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  button: { minHeight: 50, borderRadius: 13, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  primary: { backgroundColor: Brand.ink },
  secondary: { backgroundColor: Brand.surface, borderWidth: 1, borderColor: Brand.border },
  danger: { backgroundColor: Brand.danger },
  label: { fontSize: 15, fontWeight: '700' },
  primaryLabel: { color: Brand.accent },
  secondaryLabel: { color: Brand.ink },
  dangerLabel: { color: '#FFFFFF' },
  disabled: { opacity: 0.48 },
  pressed: { opacity: 0.8, transform: [{ scale: 0.99 }] },
  fieldLabel: { marginBottom: 4 },
  fieldLabelText: { color: Brand.text, fontSize: 13, fontWeight: '700' },
});
