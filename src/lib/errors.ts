/**
 * Thrown by sign-up when the account was created but the email must be confirmed first.
 * It is not a failure: the sign-up page shows a "check your email" notice instead of an error.
 */
export class EmailConfirmationNeeded extends Error {
  constructor(readonly email: string) {
    super(
      `Almost done: we sent a confirmation link to ${email}. Open it, then sign in with your new password. If you can't find it, check your Spam or Junk folder.`,
    );
    this.name = "EmailConfirmationNeeded";
  }
}
