# ADR 0007 - Terraform remote state in S3 with native lockfile

Status: Accepted (Phase 1)

## Context

Terraform state must be shared, versioned and protected from two concurrent applies (for example you and Jenkins). The older pattern used a DynamoDB table for locking.

## Decision

State is stored in a versioned, encrypted S3 bucket created by a one-time bootstrap stack. Locking uses the S3 backend's `use_lockfile = true`. Dev and prod use separate state keys.

## Consequences

- One fewer resource type to create, pay for and explain.
- Requires a Terraform version that supports S3 native locking; the required version is pinned in `versions.tf` in Phase 7.
- Bucket versioning gives a recovery path if state is corrupted.
- The bootstrap stack itself uses local state; that is the accepted chicken-and-egg cost.
