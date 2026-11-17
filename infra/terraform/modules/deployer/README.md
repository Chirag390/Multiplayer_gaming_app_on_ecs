# modules/deployer

What the pipeline needs: deploy settings published to SSM Parameter Store under `/<project>/<env>/deploy/`, a least-privilege deploy policy, and the IAM user Jenkins uses. You create that user's access key yourself, so the key never appears in Terraform state.
