/**
 * Type definitions for africastalking package
 * 
 * The africastalking package doesn't have official types,
 * so we provide minimal type definitions here.
 */

declare module "africastalking" {
  interface AfricasTalkingConfig {
    apiKey: string;
    username: string;
  }

  interface SMSRecipient {
    number: string;
    status: string;
    statusCode: number;
    messageId: string;
    cost: string;
  }

  interface SMSResponse {
    SMSMessageData: {
      Message: string;
      Recipients: SMSRecipient[];
    };
  }

  interface SMSParams {
    to: string[];
    message: string;
    from?: string;
  }

  interface SMS {
    send(params: SMSParams): Promise<SMSResponse>;
  }

  interface AfricasTalkingClient {
    SMS: SMS;
  }

  function AfricasTalking(config: AfricasTalkingConfig): AfricasTalkingClient;

  export default AfricasTalking;
}
