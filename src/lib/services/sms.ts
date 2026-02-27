import AfricasTalking from "africastalking";
import { z } from "zod";
import { createLogger } from "@/lib/utils/logger";

const log = createLogger("SMS");

/**
 * Africa's Talking SMS service for South African phone numbers
 */

const SmsParamsSchema = z.object({
  to: z.union([
    z.string().regex(/^\+27\d{9}$/, "Must be a valid SA phone number starting with +27"),
    z.array(z.string().regex(/^\+27\d{9}$/)),
  ]),
  message: z.string().min(1, "Message cannot be empty"),
});

type SendSmsParams = z.infer<typeof SmsParamsSchema>;

interface SendSmsResult {
  success: boolean;
  messageId?: string;
  error?: string;
}

/**
 * Initialize Africa's Talking client
 */
function getAfricasTalkingClient() {
  const apiKey = process.env.AFRICASTALKING_API_KEY;
  const username = process.env.AFRICASTALKING_USERNAME;

  if (!apiKey || !username) {
    throw new Error("Africa's Talking credentials not configured");
  }

  return AfricasTalking({
    apiKey,
    username,
  });
}

/**
 * Send SMS via Africa's Talking
 *
 * @param params - SMS parameters (to, message)
 * @returns Result indicating success or failure
 */
export async function sendSms(params: SendSmsParams): Promise<SendSmsResult> {
  if (process.env.NODE_ENV === "development") {
    log.info("Mock SMS sent", { to: Array.isArray(params.to) ? params.to[0] : params.to });
    return {
      success: true,
      messageId: "mock-" + Date.now(),
    };
  }

  try {
    const validatedParams = SmsParamsSchema.parse(params);
    const client = getAfricasTalkingClient();
    const sms = client.SMS;

    const senderId = process.env.AFRICASTALKING_SENDER_ID;

    const result = await sms.send({
      to: Array.isArray(validatedParams.to) ? validatedParams.to : [validatedParams.to],
      message: validatedParams.message,
      from: senderId, // Your registered sender ID (optional)
    });

    log.info("Africa's Talking response received", {
      recipientCount: result.SMSMessageData?.Recipients?.length ?? 0,
    });

    // Check if message was sent successfully
    if (result.SMSMessageData?.Recipients) {
      const recipients = result.SMSMessageData.Recipients;

      if (recipients.length === 0) {
        return { success: false, error: "No recipients in SMS response" };
      }

      // Check ALL recipients, not just the first one
      const failed = recipients.filter((r: { statusCode: number }) => r.statusCode !== 101);
      if (failed.length > 0) {
        const firstFailed = failed[0] as { status?: string };
        return {
          success: false,
          error: firstFailed.status || `${failed.length} of ${recipients.length} recipients failed`,
        };
      }

      const firstRecipient = recipients[0] as { messageId?: string };
      return {
        success: true,
        messageId: firstRecipient.messageId,
      };
    }

    return {
      success: false,
      error: "No recipient data in response",
    };
  } catch (error) {
    log.error("Africa's Talking error", {
      error: error instanceof Error ? error.message : "SMS sending failed",
    });
    return {
      success: false,
      error: error instanceof Error ? error.message : "SMS sending failed",
    };
  }
}

/**
 * Send OTP via SMS
 *
 * @param phone - South African phone number (with +27 prefix)
 * @param otp - 6-digit OTP code
 * @returns Result indicating success or failure
 */
const OtpFormat = z.string().regex(/^\d{6}$/, "OTP must be exactly 6 digits");

export async function sendOtpSms(phone: string, otp: string): Promise<SendSmsResult> {
  // Validate OTP format before embedding in SMS text
  OtpFormat.parse(otp);

  const message = `Your VerifyMzansi verification code is: ${otp}. Valid for 5 minutes. Do not share this code.`;

  return sendSms({
    to: phone,
    message,
  });
}

/**
 * Send notification SMS
 *
 * @param phone - Phone number
 * @param message - Notification message
 * @returns Result indicating success or failure
 */
export async function sendNotificationSms(phone: string, message: string): Promise<SendSmsResult> {
  return sendSms({
    to: phone,
    message: `VerifyMzansi: ${message}`,
  });
}
