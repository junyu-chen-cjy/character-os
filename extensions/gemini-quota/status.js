Promise.all([chrome.storage.local.get(['status','strategy','syncMode','checkedAt','lastOkAt','failureCount']),chrome.alarms.getAll()]).then(([status,alarms])=>{
  document.getElementById('status').textContent=JSON.stringify({
    status:status.status,
    strategy:status.strategy||null,
    syncMode:status.syncMode||'auto',
    failureCount:status.failureCount||0,
    checkedAt:status.checkedAt&&new Date(status.checkedAt).toISOString(),
    lastOkAt:status.lastOkAt&&new Date(status.lastOkAt).toISOString(),
    alarms:alarms.map(a=>({name:a.name,next:new Date(a.scheduledTime).toISOString(),minutes:a.periodInMinutes})),
  },null,2);
});
