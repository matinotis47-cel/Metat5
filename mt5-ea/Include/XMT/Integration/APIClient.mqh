//+------------------------------------------------------------------+
//| APIClient.mqh                                                    |
//+------------------------------------------------------------------+
#ifndef __XMT_API_CLIENT_MQH__
#define __XMT_API_CLIENT_MQH__

string XMT_BytesToHex(const uchar &bytes[])
{
   string hex = "";
   int n = ArraySize(bytes);
   for(int i = 0; i < n; i++)
      hex += StringFormat("%02x", bytes[i]);
   return hex;
}

// Compute HMAC-SHA256 using MQL5 built-in CryptEncode(CRYPT_HASH_SHA256)
string XMT_ComputeHmacSha256(const string secret, const string payload)
{
   uchar keyBytes[];
   int keyLen = StringToCharArray(secret, keyBytes, 0, WHOLE_ARRAY, CP_UTF8) - 1;
   ArrayResize(keyBytes, keyLen);

   uchar blockKey[64];
   ArrayInitialize(blockKey, 0);
   if(keyLen > 64)
   {
      uchar hashedKey[];
      uchar emptyKey[];
      CryptEncode(CRYPT_HASH_SHA256, keyBytes, emptyKey, hashedKey);
      for(int i = 0; i < ArraySize(hashedKey) && i < 64; i++)
         blockKey[i] = hashedKey[i];
   }
   else
   {
      for(int i = 0; i < keyLen; i++)
         blockKey[i] = keyBytes[i];
   }

   uchar iPad[64];
   uchar oPad[64];
   for(int i = 0; i < 64; i++)
   {
      iPad[i] = (uchar)(blockKey[i] ^ 0x36);
      oPad[i] = (uchar)(blockKey[i] ^ 0x5c);
   }

   uchar msgBytes[];
   int msgLen = StringToCharArray(payload, msgBytes, 0, WHOLE_ARRAY, CP_UTF8) - 1;
   ArrayResize(msgBytes, msgLen);

   uchar innerInput[];
   ArrayResize(innerInput, 64 + msgLen);
   for(int i = 0; i < 64; i++) innerInput[i] = iPad[i];
   for(int i = 0; i < msgLen; i++) innerInput[64 + i] = msgBytes[i];

   uchar innerHash[];
   uchar none[];
   CryptEncode(CRYPT_HASH_SHA256, innerInput, none, innerHash);

   uchar outerInput[];
   ArrayResize(outerInput, 64 + ArraySize(innerHash));
   for(int i = 0; i < 64; i++) outerInput[i] = oPad[i];
   for(int i = 0; i < ArraySize(innerHash); i++) outerInput[64 + i] = innerHash[i];

   uchar finalHash[];
   CryptEncode(CRYPT_HASH_SHA256, outerInput, none, finalHash);
   return XMT_BytesToHex(finalHash);
}

int XMT_SignedPost(
   const string baseUrl,
   const string path,
   const string workerId,
   const string workerSecret,
   const string bodyJson,
   string &outResponse
)
{
   string cleanBase = baseUrl;
   if(StringSubstr(cleanBase, StringLen(cleanBase) - 1, 1) == "/")
      cleanBase = StringSubstr(cleanBase, 0, StringLen(cleanBase) - 1);

   string url = cleanBase + path;
   string ts  = IntegerToString((long)TimeGMT() * 1000);
   string canonical = workerId + "." + ts + "." + bodyJson;
   string sig = XMT_ComputeHmacSha256(workerSecret, canonical);

   string headers =
      "Content-Type: application/json\r\n" +
      "x-worker-id: " + workerId + "\r\n" +
      "x-worker-timestamp: " + ts + "\r\n" +
      "x-worker-signature: " + sig + "\r\n";

   uchar postData[];
   int len = StringToCharArray(bodyJson, postData, 0, WHOLE_ARRAY, CP_UTF8) - 1;
   ArrayResize(postData, len);

   uchar result[];
   string resultHeaders = "";
   int status = WebRequest("POST", url, headers, 4000, postData, result, resultHeaders);
   if(status > 0)
      outResponse = CharArrayToString(result, 0, WHOLE_ARRAY, CP_UTF8);
   return status;
}

#endif
