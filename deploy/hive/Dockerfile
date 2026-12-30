FROM apache/hive:4.2.1

USER root

# Hadoop S3A jars ship with the Hive image; expose them on the metastore classpath.
RUN ln -sf /opt/hadoop/share/hadoop/tools/lib/hadoop-aws-3.4.1.jar /opt/hive/lib/hadoop-aws.jar && \
    ln -sf /opt/hadoop/share/hadoop/tools/lib/bundle-2.24.6.jar /opt/hive/lib/aws-sdk-bundle.jar && \
    chmod 644 /opt/hive/lib/hadoop-aws.jar /opt/hive/lib/aws-sdk-bundle.jar

ADD https://repo1.maven.org/maven2/org/postgresql/postgresql/42.7.5/postgresql-42.7.5.jar /opt/hive/lib/postgres.jar
RUN echo "69020b3bd20984543e817393f2e6c01a890ef2e37a77dd11d6d8508181d079ab  /opt/hive/lib/postgres.jar" | sha256sum -c - \
    && chmod 644 /opt/hive/lib/postgres.jar

ENV HIVE_CUSTOM_CONF_DIR=/opt/hive/custom-conf
COPY core-site.xml /opt/hive/core-site.xml.template
COPY entrypoint.sh /opt/hive/custom-entrypoint.sh
RUN chmod 755 /opt/hive/custom-entrypoint.sh && mkdir -p /opt/hive/custom-conf && chown -R hive:hive /opt/hive/custom-conf

USER hive
ENTRYPOINT ["/opt/hive/custom-entrypoint.sh"]
