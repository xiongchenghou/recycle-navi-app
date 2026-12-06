// Explicit user action only. Private qualification ownership remains in the injected session.
// A successful lifecycle leave fences the still-mounted v2 UI; failures retain it for recovery.
export async function leaveConnection(session,onLeft){
  const result=await session.leave();
  if(result?.status==='left')onLeft();
  return result;
}
