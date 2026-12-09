FROM postgres:16-bookworm
RUN apt-get update && apt-get install -y --no-install-recommends python3-pip python3-psycopg2 \
 && pip3 install --break-system-packages "patroni[etcd3]==4.0.4" \
 && rm -rf /var/lib/apt/lists/* && mkdir -p /home/postgres && chown postgres /home/postgres
COPY patroni.yml /etc/patroni.yml
COPY entrada.sh /entrada.sh
USER postgres
CMD ["sh", "/entrada.sh"]
