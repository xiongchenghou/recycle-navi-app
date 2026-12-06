import net from 'node:net';

// OS がプロセス終了時に解放する本機 IPC。TCP ポートや共有鍵は使わない。
export const PRODUCTION_AGENT_PIPE = '\\\\.\\pipe\\RecycleNaviScanner-production';

export function acquireSingleInstance(address = PRODUCTION_AGENT_PIPE): Promise<net.Server> {
  return new Promise((resolve, reject) => {
    const server = net.createServer(socket => socket.destroy());
    server.once('error', () => reject(new Error(
      '本番代理の二重起動、または単一起動の確認に失敗しました。事務所 Windows のサービス／タスクを確認してください。'
    )));
    server.listen({ path: address, exclusive: true }, () => resolve(server));
  });
}
