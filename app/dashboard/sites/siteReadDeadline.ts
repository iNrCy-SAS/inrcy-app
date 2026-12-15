/** Compose a read deadline with navigation cancellation without newer static
 * AbortSignal APIs (not available in Firefox115). Always dispose after use. */
export function siteReadDeadline(parent:AbortSignal,milliseconds:number) {
  const controller=new AbortController();
  let timedOut=false;
  const cancel=()=>controller.abort(parent.reason);
  parent.addEventListener("abort",cancel,{once:true});
  if(parent.aborted)cancel();
  const timer=setTimeout(()=>{timedOut=true;controller.abort();},milliseconds);
  return {signal:controller.signal,didTimeout:()=>timedOut,dispose:()=>{clearTimeout(timer);parent.removeEventListener("abort",cancel);}};
}
