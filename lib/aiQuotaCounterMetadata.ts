/** Shared metadata only. Counter names, admission limits, unit prices and expiries stay authoritative in aiUsageQuota. */
export const AI_QUOTA_COUNTER_METADATA_LUA = String.raw`
local quota_now=tonumber(redis.call('TIME')[1])
local quota_origins={}
local function quota_meta(counter,key)
 local value=redis.call('GET',counter)
 if not value then return nil,'absent'end
 local raw=redis.call('GET',key)
 if not raw then return nil,'unproven'end
 local ok,meta=pcall(cjson.decode,raw)
 local ttl=tonumber(redis.call('TTL',counter))
 if not ok or type(meta)~='table'or meta.version~=1 or type(meta.epoch)~='string'or tonumber(meta.value)~=tonumber(value)or ttl<0 or math.abs(tonumber(meta.expiresAt or 0)-(quota_now+ttl))>2 then return nil,'unproven'end
 return meta,'proven'
end
local function quota_prepare(counters,metadata,token)
 local epochs={}
 for i=1,#counters do local meta,status=quota_meta(counters[i],metadata[i]);epochs[i]=meta and meta.epoch or(token..':'..i);quota_origins[metadata[i]]=meta and meta.provenNew==true or status=='absent'end
 return epochs
end
local function quota_store(counters,metadata,epochs)
 for i=1,#counters do
  local value=redis.call('GET',counters[i])
  if not value then redis.call('DEL',metadata[i])else
   local ttl=tonumber(redis.call('TTL',counters[i]))
   local proven=quota_origins[metadata[i]]
   if proven==nil then local raw=redis.call('GET',metadata[i]);if raw then local ok,old=pcall(cjson.decode,raw);proven=ok and old.epoch==epochs[i]and old.provenNew==true end end
   if ttl>0 then redis.call('SET',metadata[i],cjson.encode({version=1,epoch=epochs[i],value=tonumber(value),expiresAt=quota_now+ttl,provenNew=proven==true}),'EX',ttl)else redis.call('DEL',metadata[i])end
  end
 end
end
local function quota_keep_reservation_ttl(counter,minimum)
 local ttl=tonumber(redis.call('TTL',counter))
 if ttl<minimum then redis.call('EXPIRE',counter,minimum)end
end
local function quota_bind_reservation(key,epochs,credits,reference,ttl)
 redis.call('SET',key,cjson.encode({version=1,epochs=epochs,credits=credits,reference=reference}),'EX',ttl)
end
local function quota_reservation_plan(key,counters,metadata,credits,reference)
 local raw=redis.call('GET',key)
 if not raw then return nil end
 local ok,proof=pcall(cjson.decode,raw)
 if not ok or type(proof)~='table'or proof.version~=1 or proof.credits~=credits or proof.reference~=reference or type(proof.epochs)~='table'or #proof.epochs~=#counters then return nil end
 local actions={}
 for i=1,#counters do
  local meta,status=quota_meta(counters[i],metadata[i])
  if status=='unproven'or type(proof.epochs[i])~='string'then return nil end
  if status=='absent'then actions[i]=false
  elseif meta.epoch==proof.epochs[i]then actions[i]=meta.epoch
  elseif meta.provenNew==true then actions[i]=false
  else return nil end
 end
 return actions
end
local function quota_release_reserved(counters,metadata,actions,credits)
 for i=1,#counters do if actions[i]then
  local next=tonumber(redis.call('GET',counters[i])or'0')-credits
  if next>0 then redis.call('SET',counters[i],next,'KEEPTTL')else redis.call('DEL',counters[i])end
  quota_store({counters[i]},{metadata[i]},{actions[i]})
 end end
end
`;
export const aiQuotaCounterMetadataKey = (counterKey: string): string => counterKey + ":cycle";
