import "reflect-metadata"
import { expect } from "chai"
import type { ChangefeedJob, DataSource } from "../../../../src/index"
import { TypeORMError } from "../../../../src/index"
import {
    closeTestingConnections,
    createTestingConnections,
    reloadTestingDatabases,
} from "../../../utils/test-utils"
import { Account } from "./entity/Account"

const SINK_URI =
    "webhook-https://localhost:9/account-changes?insecure_tls_skip_verify=true"

const createAccountChangeQuery = (dataSource: DataSource) =>
    dataSource
        .createQueryBuilder()
        .select("account.id", "id")
        .addSelect("account.balance", "balance")
        .addSelect("(cdc_prev).balance", "previous_balance")
        .from(Account, "account")
        .where("(cdc_prev).balance IS NULL")
        .orWhere("account.balance IS DISTINCT FROM (cdc_prev).balance")

const readLogicalTimestamp = async (
    dataSource: DataSource,
): Promise<string> => {
    const [timestampRow] = await dataSource.query(
        "SELECT cluster_logical_timestamp()::STRING AS logical_timestamp",
    )
    return timestampRow.logical_timestamp
}

const readJobDescription = async (
    dataSource: DataSource,
    changefeedJobId: string,
): Promise<string> => {
    const [jobRow] = await dataSource.query(
        "SELECT description FROM [SHOW CHANGEFEED JOBS] WHERE job_id = $1",
        [changefeedJobId],
    )
    return jobRow.description
}

const findChangefeedJob = async (
    dataSource: DataSource,
    changefeedJobId: string,
): Promise<ChangefeedJob | undefined> => {
    const listedChangefeedJobs = await dataSource.manager.getChangefeedJobs()
    return listedChangefeedJobs.find(
        (changefeedJob) => changefeedJob.jobId === changefeedJobId,
    )
}

describe("query builder > changefeed", () => {
    let dataSources: DataSource[]
    before(async () => {
        dataSources = await createTestingConnections({
            entities: [__dirname + "/entity/*{.js,.ts}"],
            enabledDrivers: ["cockroachdb", "better-sqlite3"],
        })
        for (const dataSource of dataSources) {
            if (dataSource.driver.options.type === "cockroachdb")
                await dataSource.query(
                    "SET CLUSTER SETTING kv.rangefeed.enabled = true",
                )
        }
    })
    beforeEach(() => reloadTestingDatabases(dataSources))
    afterEach(() =>
        Promise.all(
            dataSources.map(async (dataSource) => {
                if (dataSource.driver.options.type !== "cockroachdb") return

                await dataSource.query(
                    "CANCEL JOBS (SELECT job_id FROM [SHOW CHANGEFEED JOBS] WHERE status IN ('pending', 'running', 'paused'))",
                )
            }),
        ),
    )
    after(() => closeTestingConnections(dataSources))

    it("should create a changefeed from the query and list its job", () =>
        Promise.all(
            dataSources.map(async (dataSource) => {
                if (dataSource.driver.options.type !== "cockroachdb") return

                const logicalTimestamp = await readLogicalTimestamp(dataSource)
                const changefeedJobId = await createAccountChangeQuery(
                    dataSource,
                ).createChangefeed(SINK_URI, {
                    cursor: logicalTimestamp,
                    updated: true,
                    webhookSinkConfig: {
                        Flush: { Messages: 100, Frequency: "1s" },
                    },
                })

                const createdChangefeedJob = await findChangefeedJob(
                    dataSource,
                    changefeedJobId,
                )
                expect(createdChangefeedJob?.status).to.be.oneOf([
                    "pending",
                    "running",
                ])
                expect(createdChangefeedJob?.sinkUri).to.equal(SINK_URI)
                expect(createdChangefeedJob?.fullTableNames).to.deep.equal([
                    `${dataSource.driver.database}.public.account`,
                ])
                expect(createdChangefeedJob?.error).to.equal("")

                const jobDescription = await readJobDescription(
                    dataSource,
                    changefeedJobId,
                )
                expect(jobDescription).to.include(
                    `cursor = '${logicalTimestamp}'`,
                )
                expect(jobDescription).to.include("updated")
                expect(jobDescription).to.include(
                    `webhook_sink_config = '{"Flush":{"Messages":100,"Frequency":"1s"}}'`,
                )
                expect(jobDescription).to.include("FROM account AS account")
            }),
        ))

    it("should pass the webhook auth header as a parameter and redact it in the job description", () =>
        Promise.all(
            dataSources.map(async (dataSource) => {
                if (dataSource.driver.options.type !== "cockroachdb") return

                const changefeedJobId = await createAccountChangeQuery(
                    dataSource,
                ).createChangefeed(SINK_URI, {
                    webhookAuthHeader: "Bearer account-changes-token",
                })

                const jobDescription = await readJobDescription(
                    dataSource,
                    changefeedJobId,
                )
                expect(jobDescription).to.include(
                    "webhook_auth_header = 'redacted'",
                )
                expect(jobDescription).not.to.include("account-changes-token")
            }),
        ))

    it("should cancel a changefeed job", () =>
        Promise.all(
            dataSources.map(async (dataSource) => {
                if (dataSource.driver.options.type !== "cockroachdb") return

                const changefeedJobId =
                    await createAccountChangeQuery(dataSource).createChangefeed(
                        SINK_URI,
                    )
                await dataSource.manager.cancelJob(changefeedJobId)

                const canceledChangefeedJob = await findChangefeedJob(
                    dataSource,
                    changefeedJobId,
                )
                expect(canceledChangefeedJob?.status).to.be.oneOf([
                    "cancel-requested",
                    "canceled",
                ])
            }),
        ))

    it("should throw error if the changefeed query has parameters", () =>
        Promise.all(
            dataSources.map(async (dataSource) => {
                if (dataSource.driver.options.type !== "cockroachdb") return

                await createAccountChangeQuery(dataSource)
                    .andWhere("account.balance > :minimumBalance", {
                        minimumBalance: 10,
                    })
                    .createChangefeed(SINK_URI)
                    .should.be.rejectedWith(
                        TypeORMError,
                        "A changefeed query cannot have parameters",
                    )
            }),
        ))

    it("should throw error if a changefeed is created inside a transaction", () =>
        Promise.all(
            dataSources.map(async (dataSource) => {
                if (dataSource.driver.options.type !== "cockroachdb") return

                await dataSource.manager
                    .transaction((entityManager) =>
                        entityManager
                            .createQueryBuilder()
                            .select("account.id", "id")
                            .from(Account, "account")
                            .createChangefeed(SINK_URI),
                    )
                    .should.be.rejectedWith(
                        TypeORMError,
                        "A changefeed cannot be created inside a transaction",
                    )
            }),
        ))

    it("should throw error if changefeeds are used with unsupported driver", () =>
        Promise.all(
            dataSources.map(async (dataSource) => {
                if (dataSource.driver.options.type === "cockroachdb") return

                await createAccountChangeQuery(dataSource)
                    .createChangefeed(SINK_URI)
                    .should.be.rejectedWith(
                        TypeORMError,
                        "createChangefeed is supported only by CockroachDB",
                    )
                await dataSource.manager
                    .getChangefeedJobs()
                    .should.be.rejectedWith(
                        TypeORMError,
                        "getChangefeedJobs is supported only by CockroachDB",
                    )
                await dataSource.manager
                    .cancelJob("1")
                    .should.be.rejectedWith(
                        TypeORMError,
                        "cancelJob is supported only by CockroachDB",
                    )
            }),
        ))
})
