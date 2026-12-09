import { AI_QUOTA_COUNTER_METADATA_LUA } from "../aiQuotaCounterMetadata.ts";
/** One atomic Redis transaction for existing general quota counters + a durable Sites receipt. */
export const SITE_GENERATION_CREDIT_RECEIPT_SECONDS = 90 * 24 * 60 * 60;
export const SITE_GENERATION_CREDIT_LUA = String.raw`${AI_QUOTA_COUNTER_METADATA_LUA}
local units=tonumber(ARGV[1])
local reserveTtl=tonumber(ARGV[2])
local weekLimit=tonumber(ARGV[3])
local monthLimit=tonumber(ARGV[4])
local weekSeconds=tonumber(ARGV[5])
local monthSeconds=tonumber(ARGV[6])
local receiptTtl=tonumber(ARGV[7])
local reference=ARGV[8]
local command=ARGV[9]
local finalMarkerTtl=tonumber(ARGV[10])
if units~=1 or reserveTtl<1 or receiptTtl<1 or finalMarkerTtl<1 or weekLimit<1 or monthLimit<1 or weekSeconds<1 or monthSeconds<1 then return redis.error_reply('SITE_QUOTA_INVALID_POLICY') end
if command~='reserve' and command~='observe' and command~='commit' and command~='rollback' and command~='refund' then return redis.error_reply('SITE_QUOTA_INVALID_COMMAND') end
local now=tonumber(redis.call('TIME')[1])
local raw=redis.call('GET',KEYS[6])
local receipt=nil
if raw then
 receipt=cjson.decode(raw)
 if receipt.version~=1 or receipt.reference~=reference or receipt.credits~=units then return redis.error_reply('SITE_QUOTA_RECEIPT_CONFLICT') end
end
local function number(key) return tonumber(redis.call('GET',key)or'0')end
local function save(value)
 value.updatedAt=now
 redis.call('SET',KEYS[6],cjson.encode(value),'EX',receiptTtl)
 return cjson.encode(value)
end
local function fresh(state,reason)
 return {version=1,reference=reference,credits=units,state=state,reason=reason,createdAt=now,updatedAt=now}
end
local function decrement(key)
 local next=number(key)-units
 if next>0 then redis.call('SET',key,next,'KEEPTTL')else redis.call('DEL',key)end
end
local counterKeys={KEYS[1],KEYS[2],KEYS[3],KEYS[4]}
local metadataKeys={KEYS[7],KEYS[8],KEYS[9],KEYS[10]}
local function uncertain(reason)
 local result={}
 if receipt then for key,value in pairs(receipt)do result[key]=value end else result=fresh('unknown',reason)end
 result.state='unknown';result.reason=reason
 return cjson.encode(result)
end
local function plan(indices,epochs)
 local actions={}
 for n=1,#indices do
  local i=indices[n]
  local meta,status=quota_meta(counterKeys[i],metadataKeys[i])
  if status=='unproven'then return nil end
  if status=='absent'then actions[n]=false
  elseif not epochs or not epochs[n]then return nil
  elseif meta.epoch~=epochs[n]and meta.provenNew~=true then return nil
  else actions[n]=meta.epoch==epochs[n]and meta.epoch or false end
 end
 return actions
end
local function apply(indices,actions)
 for n=1,#indices do if actions[n]then
  local i=indices[n];decrement(counterKeys[i]);quota_store({counterKeys[i]},{metadataKeys[i]},{actions[n]})
 end end
end
local function release(reason)
 -- An absent NEW receipt is not a read-based proof. Write a cancellation
 -- tombstone atomically so a delayed reserve can never debit it afterwards.
 if not receipt then receipt=fresh('rolled_back',reason)
 elseif receipt.state=='reserved'then
  local marker=redis.call('GET',KEYS[5])
  if marker=='rolled_back'then receipt.state='rolled_back';receipt.reason='released_marker_proof';return save(receipt)end
  if marker and marker~='reserved'and marker~='rolled_back'then return uncertain('marker_receipt_mismatch')end
  local actions=plan({3,4},receipt.reservedEpochs)
  if not actions then return uncertain('counter_cycle_unproven')end
  apply({3,4},actions)
  if not marker or not actions[1]or not actions[2]then reason='reservation_expired'end
  receipt.state='rolled_back';receipt.reason=reason
 elseif receipt.state~='denied'then return cjson.encode(receipt)
 else receipt.state='rolled_back';receipt.reason=reason end
 redis.call('SET',KEYS[5],'rolled_back','EX',finalMarkerTtl)
 return save(receipt)
end
if command=='reserve'then
 if receipt then return cjson.encode(receipt)end
 for i=1,2 do
  local limit=i==1 and weekLimit or monthLimit
  if number(KEYS[i])+number(KEYS[i+2])+units>limit then
   receipt=fresh('denied','quota_exceeded');receipt.period=i==1 and'week'or'month'
   return save(receipt)
  end
 end
 local epochs=quota_prepare({KEYS[3],KEYS[4]},{KEYS[9],KEYS[10]},reference..':reserved')
 for i=3,4 do redis.call('INCRBY',KEYS[i],units);quota_keep_reservation_ttl(KEYS[i],reserveTtl)end
 quota_store({KEYS[3],KEYS[4]},{KEYS[9],KEYS[10]},epochs)
 redis.call('SET',KEYS[5],'reserved','EX',reserveTtl)
 local value=fresh('reserved','reserved');value.reservedEpochs=epochs;return save(value)
end
if command=='rollback'then return release('cancelled')end
if command=='observe'then
 if not receipt then return cjson.encode(fresh('unknown','receipt_missing'))end
 if receipt.state=='reserved'and not redis.call('GET',KEYS[5])then return release('reservation_expired')end
 return cjson.encode(receipt)
end
if command=='commit'then
 if not receipt then return cjson.encode(fresh('unknown','receipt_missing'))end
 if receipt.state~='reserved'then return cjson.encode(receipt)end
 local marker=redis.call('GET',KEYS[5])
 if not marker then return release('reservation_expired')end
 if marker~='reserved'then return uncertain('marker_receipt_mismatch')end
 local actions=plan({3,4},receipt.reservedEpochs)
 if not actions then return uncertain('counter_cycle_unproven')end
 if not actions[1]or not actions[2]then return release('reservation_expired')end
 apply({3,4},actions)
 local usedEpochs=quota_prepare({KEYS[1],KEYS[2]},{KEYS[7],KEYS[8]},reference..':used')
 local deadlines={}
 for i=1,2 do
  local next=redis.call('INCRBY',KEYS[i],units)
  local seconds=i==1 and weekSeconds or monthSeconds
  if next==units or redis.call('TTL',KEYS[i])<1 then redis.call('EXPIRE',KEYS[i],seconds)end
  deadlines[i]=now+math.max(0,tonumber(redis.call('TTL',KEYS[i])))
 end
 quota_store({KEYS[1],KEYS[2]},{KEYS[7],KEYS[8]},usedEpochs)
 receipt.state='committed';receipt.reason='committed';receipt.periodDeadlines=deadlines;receipt.usedEpochs=usedEpochs
 redis.call('SET',KEYS[5],'committed','EX',finalMarkerTtl)
 return save(receipt)
end
if command=='refund'then
 if not receipt or receipt.state=='reserved'or receipt.state=='denied'then return release('cancelled_and_released')end
 if receipt.state~='committed'then return cjson.encode(receipt)end
 -- Epochs, maintained by every legacy writer too, bind refunds to the actual
 -- cycle even when counters are deleted/recreated within the same second.
 local actions=plan({1,2},receipt.usedEpochs)
 if not actions then return uncertain('counter_cycle_unproven')end
 apply({1,2},actions)
 receipt.state='refunded';receipt.reason='refunded'
 redis.call('SET',KEYS[5],'refunded','EX',finalMarkerTtl)
 return save(receipt)
end
return redis.error_reply('SITE_QUOTA_INVALID_COMMAND')
`;
