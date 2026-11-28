/** The one example screen. It only shows state; the decisions live in src/domain/counter.ts. */
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { counterLabel, createCounter, increment, isFull } from '@/domain/counter';

export default function Home() {
  const [counter, setCounter] = useState(() => createCounter(5));
  const full = isFull(counter);
  return (
    <View style={styles.container}>
      <Text style={styles.count} accessibilityRole="header">
        {counterLabel(counter)}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ disabled: full }}
        disabled={full}
        onPress={() => {
          setCounter(increment);
        }}
        style={[styles.button, full && styles.disabled]}
      >
        <Text style={styles.buttonLabel}>Add one</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 24 },
  count: { fontSize: 48, fontWeight: '600' },
  button: {
    backgroundColor: '#1f5fd6',
    borderRadius: 8,
    paddingHorizontal: 24,
    paddingVertical: 12,
  },
  disabled: { opacity: 0.4 },
  buttonLabel: { color: '#fff', fontSize: 17 },
});
