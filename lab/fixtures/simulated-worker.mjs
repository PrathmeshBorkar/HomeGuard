// Offline test double only. This is not Tirion or a Sonar result.
import process from 'node:process';
process.stdin.resume();
process.stdout.write(JSON.stringify({kind:"'auth'",seconds:'entry.windowSeconds',failed:'entry.failureCount'}));
