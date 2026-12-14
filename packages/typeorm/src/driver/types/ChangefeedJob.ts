/**
 * CockroachDB changefeed job as `SHOW CHANGEFEED JOBS` lists it.
 */
export interface ChangefeedJob {
    /**
     * Id of the job.
     */
    readonly jobId: string

    /**
     * Current state of the job.
     */
    readonly status:
        | "pending"
        | "paused"
        | "pause-requested"
        | "failed"
        | "succeeded"
        | "canceled"
        | "cancel-requested"
        | "running"
        | "retry-running"
        | "retry-reverting"
        | "reverting"
        | "revert-failed"

    /**
     * Sink the changefeed sends its messages to.
     */
    readonly sinkUri: string

    /**
     * Full names of the watched tables, such as "defaultdb.public.users".
     */
    readonly fullTableNames: string[]

    /**
     * Timestamp at or before which every change has been sent.
     */
    readonly highWaterTimestamp: string | null

    /**
     * Error that stopped the job, empty while the job runs.
     */
    readonly error: string
}
