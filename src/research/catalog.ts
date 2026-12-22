export interface Project {
  name:string; repo:string; capability:string; signals:string[];
  benefit:string; conflict:string; security:string; pilot:string; rollback:string;
  ramMiB:number; diskMiB:number; cores:number;
}
// Planning budgets for isolated pilots only, not measured use or upstream minimums.
export const catalog:readonly Project[] = [
  {name:'Uptime Kuma',repo:'louislam/uptime-kuma',capability:'availability alerts',signals:['nginx','app','immich'],
    benefit:'Independent availability alerts between HomeGuard samples',conflict:'Avoid duplicate notifications and host port 3001.',
    security:'Restrict dashboard access and notification secrets.',pilot:'Probe one disposable HTTP endpoint and verify a test alert.',rollback:'Remove the test monitor and notification route.',ramMiB:256,diskMiB:512,cores:0.5},
  {name:'Restic',repo:'restic/restic',capability:'backup creation',signals:['missing','invalid','corrupt','stale','backup'],
    benefit:'Encrypted snapshots with independent restore drills beyond checksum verification',conflict:'Avoid overlap with backup jobs and disk-intensive scans.',
    security:'Keep the repository password separate from backup media.',pilot:'Back up a disposable folder and restore to a different directory.',rollback:'Disable the test schedule; retain verified snapshots and keys.',ramMiB:512,diskMiB:2048,cores:1},
  {name:'Netdata',repo:'netdata/netdata',capability:'host metrics',signals:['pressure','app'],
    benefit:'Detailed live resource diagnostics',conflict:'Avoid collecting identical metrics twice.',security:'Review host capabilities; disable unneeded remote integrations.',
    pilot:'Evaluate a single isolated Linux guest with a private dashboard.',rollback:'Stop the test agent and revoke collector access.',ramMiB:512,diskMiB:1024,cores:1},
  {name:'Grafana',repo:'grafana/grafana',capability:'metrics visualization',signals:['pressure','dns','app'],
    benefit:'Trend visualization across existing metrics sources',conflict:'Requires a compatible data source; check port 3000.',security:'Use read-only credentials and restrict dashboard sharing.',
    pilot:'Connect a test data source and chart one trend.',rollback:'Remove the test data source and revoke credentials.',ramMiB:512,diskMiB:1024,cores:1},
  {name:'Prometheus',repo:'prometheus/prometheus',capability:'host metrics',signals:['pressure','app','dns'],
    benefit:'Historical metrics for capacity and reliability analysis',conflict:'Retention and scrape frequency affect storage and load.',security:'Keep scrape targets private and restrict query access.',
    pilot:'Scrape one test exporter with short retention.',rollback:'Remove scrape jobs and stop the test instance.',ramMiB:1024,diskMiB:4096,cores:1},
  {name:'AdGuard Home',repo:'AdguardTeam/AdGuardHome',capability:'DNS filtering',signals:['dns'],
    benefit:'DNS policy filtering in addition to name resolution',conflict:'Existing DNS listeners may occupy port 53.',security:'Never expose a public resolver; minimize query retention.',
    pilot:'Test one isolated client without changing router DNS.',rollback:'Restore the client resolver and stop the test instance.',ramMiB:256,diskMiB:512,cores:0.5},
  {name:'Beszel',repo:'henrygd/beszel',capability:'host metrics',signals:['pressure','app'],
    benefit:'Lightweight historical host resource trends',conflict:'Avoid overlapping host collectors.',security:'Restrict agent keys and hub access; avoid raw Docker socket access.',
    pilot:'Pair one isolated test agent and verify memory history.',rollback:'Unpair the agent and revoke its key.',ramMiB:128,diskMiB:512,cores:0.5},
  {name:'Dozzle',repo:'amir20/dozzle',capability:'container log viewing',signals:['format','auth','web','services'],
    benefit:'Correlate container logs during investigations',conflict:'Requires a restricted log source; avoid duplicate viewers.',security:'Logs may contain secrets. Do not grant unrestricted Docker access.',
    pilot:'Evaluate synthetic logs through a restricted proxy only.',rollback:'Revoke proxy access and remove the test viewer.',ramMiB:128,diskMiB:256,cores:0.5}
];
export const source = (p:Project)=>`https://github.com/${p.repo}`;
