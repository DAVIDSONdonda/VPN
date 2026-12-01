import React from 'react';
import { SafeAreaView, StatusBar, StyleSheet } from 'react-native';
import ProxyFormScreen from './src/screens/ProxyFormScreen';

export default function App() {
  return (
    <SafeAreaView style={styles.safe}>
      <StatusBar barStyle="light-content" backgroundColor="#14171f" />
      <ProxyFormScreen />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: '#14171f',
  },
});
