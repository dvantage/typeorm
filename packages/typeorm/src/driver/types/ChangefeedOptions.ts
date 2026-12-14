/**
 * Options of a CockroachDB changefeed created by `createChangefeed`.
 */
export interface ChangefeedOptions {
    /**
     * Emits only the changes after this timestamp, without the current rows of the table.
     * Takes a decimal timestamp, such as `cluster_logical_timestamp()` returns.
     */
    readonly cursor?: string

    /**
     * Adds the timestamp of the change to every message.
     */
    readonly updated?: boolean

    /**
     * Value of the Authorization header of every webhook request.
     */
    readonly webhookAuthHeader?: string

    /**
     * Batching and retries of webhook requests.
     */
    readonly webhookSinkConfig?: {
        /**
         * When a batch of messages is sent.
         */
        readonly Flush?: {
            /**
             * Sends the batch once it holds this many messages.
             */
            readonly Messages?: number

            /**
             * Sends the batch once its messages reach this many bytes.
             */
            readonly Bytes?: number

            /**
             * Sends the batch this long after its first message, such as "1s".
             */
            readonly Frequency?: string
        }

        /**
         * How a failed request is sent again.
         */
        readonly Retry?: {
            /**
             * Number of retries after a failed request, or "inf" to retry without a limit.
             */
            readonly Max?: number | "inf"

            /**
             * Delay before the first retry, such as "500ms". Each next delay doubles, up to 30 seconds.
             */
            readonly Backoff?: string
        }
    }
}
