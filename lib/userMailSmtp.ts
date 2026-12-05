import "server-only";
import { isIP } from "node:net";
import nodemailer from "nodemailer";
import { resolveMailNetworkTarget } from "@/lib/mailNetworkTarget";

type UserMailSmtpConfig = {
  host: string;
  port: number;
  secure: boolean;
  auth: { user: string; pass: string };
};

/** User-supplied mail servers always use a validated, pinned destination and strict TLS. */
export async function createUserMailSmtpTransport(config: UserMailSmtpConfig) {
  const target = await resolveMailNetworkTarget(config.host, config.port);
  return nodemailer.createTransport({
    host: target.address,
    port: target.port,
    secure: config.secure,
    auth: config.auth,
    requireTLS: !config.secure,
    opportunisticTLS: false,
    tls: {
      rejectUnauthorized: true,
      minVersion: "TLSv1.2",
      ...(isIP(target.hostname) ? {} : { servername: target.hostname }),
    },
    connectionTimeout: 15_000,
    greetingTimeout: 10_000,
    socketTimeout: 45_000,
    logger: false,
    debug: false,
  });
}
