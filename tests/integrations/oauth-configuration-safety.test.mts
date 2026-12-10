import assert from "node:assert/strict";
import test from "node:test";
import type * as CryptoModule from "../../lib/oauthCrypto.ts";
import { runtimeModules } from "../inragent/runtime-module-loader.mts";

const crypto=runtimeModules()<typeof CryptoModule>("lib/oauthCrypto.ts");
const configuredKey=Buffer.alloc(32,23).toString("base64");
function withKey(value:string|undefined,body:()=>void){
  const previous=process.env.INRCY_CREDENTIALS_SECRET;
  if(value===undefined)delete process.env.INRCY_CREDENTIALS_SECRET;else process.env.INRCY_CREDENTIALS_SECRET=value;
  try{body();}finally{if(previous===undefined)delete process.env.INRCY_CREDENTIALS_SECRET;else process.env.INRCY_CREDENTIALS_SECRET=previous;}
}

test("absent or invalid local encryption configuration never returns ciphertext or legacy text as credentials",()=>{
  let encrypted="";withKey(configuredKey,()=>{encrypted=crypto.encryptToken("synthetic-credential-for-unit-test");});
  for(const key of [undefined,"","not-base64",Buffer.alloc(31,23).toString("base64"),Buffer.alloc(33,23).toString("base64")])withKey(key,()=>{
    for(const action of [()=>crypto.decryptToken(encrypted),()=>crypto.tryDecryptToken(encrypted),()=>crypto.tryDecryptToken("legacy_plain_fixture"),()=>crypto.encryptToken("synthetic")]){
      assert.throws(action,error=>crypto.isOAuthConfigurationError(error)&&Boolean(error&&typeof error === "object"&&"code" in error&&error.code==="OAUTH_CONFIGURATION_INVALID"));
    }
    assert.equal(crypto.tryDecryptToken(null),null);assert.equal(crypto.tryDecryptToken(""),null);
  });
});

test("valid configuration preserves the existing AES-GCM envelope and legacy plaintext compatibility",()=>withKey(configuredKey,()=>{
  const plain="synthetic-oauth-credential",encrypted=crypto.encryptToken(plain);
  assert.notEqual(encrypted,plain);assert.equal(Buffer.from(encrypted,"base64").length,28+Buffer.byteLength(plain));
  assert.equal(crypto.decryptToken(encrypted),plain);assert.equal(crypto.tryDecryptToken(encrypted),plain);
  assert.equal(crypto.tryDecryptToken("legacy_plain_fixture"),"legacy_plain_fixture");
}));

test("configuration errors remain identifiable across wrappers without exposing any secret value",()=>{
  const error=new crypto.OAuthConfigurationError("server configuration unavailable");
  assert.equal(crypto.isOAuthConfigurationError(error),true);
  assert.equal(crypto.isOAuthConfigurationError({code:"OAUTH_CONFIGURATION_INVALID",message:"opaque wrapper"}),true);
  assert.equal(crypto.isOAuthConfigurationError(new Error(error.message)),true);
  assert.equal(crypto.isOAuthConfigurationError(new Error("invalid_grant")),false);
});
