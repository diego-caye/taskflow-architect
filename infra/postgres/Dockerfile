FROM postgres:18.7-alpine

# Only used on AWS, where this same image prepares RDS.
COPY --from=certs --chmod=0644 rds-global-bundle.pem /etc/ssl/certs/
COPY --chmod=0755 create-databases.sh /docker-entrypoint-initdb.d/10-create-databases.sh
