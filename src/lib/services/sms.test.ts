import { describe, it, expect, vi, beforeEach } from "vitest";

const mockSmsSend = vi.fn();
vi.mock("africastalking", () => ({
  default: vi.fn().mockImplementation(() => ({
    SMS: { send: mockSmsSend },
  })),
}));

import { sendSms, sendOtpSms, sendNotificationSms } from "./sms";

describe("sms service", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.AFRICASTALKING_API_KEY = "test-key";
    process.env.AFRICASTALKING_USERNAME = "sandbox";
    process.env.AFRICASTALKING_SENDER_ID = "VerifyMzansi";
  });

  describe("sendSms", () => {
    it("sends SMS successfully", async () => {
      mockSmsSend.mockResolvedValue({
        SMSMessageData: {
          Recipients: [{ statusCode: 101, messageId: "sms-123", status: "Success" }],
        },
      });

      const result = await sendSms({
        to: "+27821234567",
        message: "Hello",
      });

      expect(result.success).toBe(true);
      expect(result.messageId).toBe("sms-123");
    });

    it("handles array of recipients", async () => {
      mockSmsSend.mockResolvedValue({
        SMSMessageData: {
          Recipients: [{ statusCode: 101, messageId: "sms-456" }],
        },
      });

      const result = await sendSms({
        to: ["+27821234567", "+27829876543"],
        message: "Bulk message",
      });

      expect(result.success).toBe(true);
      expect(mockSmsSend).toHaveBeenCalledWith(
        expect.objectContaining({
          to: ["+27821234567", "+27829876543"],
        })
      );
    });

    it("returns failure for non-101 status code", async () => {
      mockSmsSend.mockResolvedValue({
        SMSMessageData: {
          Recipients: [{ statusCode: 403, status: "Insufficient balance" }],
        },
      });

      const result = await sendSms({
        to: "+27821234567",
        message: "Fail test",
      });

      expect(result.success).toBe(false);
      expect(result.error).toBe("Insufficient balance");
    });

    it("returns failure when no recipient data", async () => {
      mockSmsSend.mockResolvedValue({ SMSMessageData: {} });

      const result = await sendSms({
        to: "+27821234567",
        message: "No recipients",
      });

      expect(result.success).toBe(false);
      expect(result.error).toBe("No recipient data in response");
    });

    it("catches thrown errors", async () => {
      mockSmsSend.mockRejectedValue(new Error("API Down"));

      const result = await sendSms({
        to: "+27821234567",
        message: "crash",
      });

      expect(result.success).toBe(false);
      expect(result.error).toBe("API Down");
    });
  });

  describe("sendOtpSms", () => {
    it("sends OTP with correct format", async () => {
      mockSmsSend.mockResolvedValue({
        SMSMessageData: {
          Recipients: [{ statusCode: 101, messageId: "otp-1" }],
        },
      });

      const result = await sendOtpSms("+27821234567", "123456");

      expect(result.success).toBe(true);
      expect(mockSmsSend).toHaveBeenCalledWith(
        expect.objectContaining({
          message: expect.stringContaining("123456"),
        })
      );
    });
  });

  describe("sendNotificationSms", () => {
    it("prefixes message with VerifyMzansi", async () => {
      mockSmsSend.mockResolvedValue({
        SMSMessageData: {
          Recipients: [{ statusCode: 101, messageId: "notif-1" }],
        },
      });

      await sendNotificationSms("+27821234567", "Your listing was approved");

      expect(mockSmsSend).toHaveBeenCalledWith(
        expect.objectContaining({
          message: "VerifyMzansi: Your listing was approved",
        })
      );
    });
  });
});
