import { dashboard, host, port } from './server.ts';
const server=dashboard();
server.on('error',()=>{
  console.error(`Cannot listen on ${host}:${port}. Check that the port is free.`);
  process.exitCode=1;
});
server.listen(port,host,()=>console.log(`HomeGuard · read-only · http://${host}:${port}`));
