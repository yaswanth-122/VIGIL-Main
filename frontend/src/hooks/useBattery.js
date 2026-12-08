import { useState, useEffect } from 'react';

/**
 * Real device Battery Monitoring API hook.
 * Safely handles mobile browsers (iOS Safari / Firefox / non-HTTPS) where navigator.getBattery is unavailable.
 */
export function useBattery() {
  const [batteryLevel, setBatteryLevel] = useState(null);
  const [isCharging, setIsCharging] = useState(false);
  const [isSupported, setIsSupported] = useState(false);

  useEffect(() => {
    if (typeof navigator === 'undefined' || typeof navigator.getBattery !== 'function') {
      setIsSupported(false);
      return;
    }

    let isMounted = true;
    let batteryRef = null;

    const handleBatteryChange = () => {
      if (!isMounted || !batteryRef) return;
      const rawLevel = batteryRef.level;
      if (typeof rawLevel === 'number' && Number.isFinite(rawLevel)) {
        setBatteryLevel(Math.min(100, Math.max(0, Math.round(rawLevel * 100))));
        setIsCharging(Boolean(batteryRef.charging));
        setIsSupported(true);
      }
    };

    navigator
      .getBattery()
      .then((battery) => {
        if (!isMounted || !battery) return;
        batteryRef = battery;
        handleBatteryChange();
        battery.addEventListener('levelchange', handleBatteryChange);
        battery.addEventListener('chargingchange', handleBatteryChange);
      })
      .catch(() => {
        if (isMounted) setIsSupported(false);
      });

    return () => {
      isMounted = false;
      if (batteryRef) {
        batteryRef.removeEventListener('levelchange', handleBatteryChange);
        batteryRef.removeEventListener('chargingchange', handleBatteryChange);
      }
    };
  }, []);

  let warningLevel = 'NORMAL';
  if (isSupported && typeof batteryLevel === 'number') {
    if (batteryLevel < 10) {
      warningLevel = 'EMERGENCY';
    } else if (batteryLevel <= 20) {
      warningLevel = 'CRITICAL';
    } else if (batteryLevel <= 30) {
      warningLevel = 'LOW';
    }
  }

  return {
    batteryLevel,
    isCharging,
    warningLevel,
    isSupported
  };
}
