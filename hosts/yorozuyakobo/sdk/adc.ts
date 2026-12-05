export type AdcChannel = {
  port: number;
  pin: number;
  channel: number;
  valid: boolean;
  raw: number;
  occupied: number;
  mv: number;
};

export type AdcStatus = {
  pro: boolean;
  enabled: boolean;
  mask: number;
  monitorValid: boolean;
  fault: number;
  requestedHz: number;
  configuredHz: number;
  actualHz: number;
  budgetHz: number;
  monitorHz: number;
  missed: number;
  vccMv: number;
  temperatureC: number;
  ccMv: number;
  monitorSamples: number;
  userSamples: number;
  ready: boolean;
  channels: AdcChannel[];
};
