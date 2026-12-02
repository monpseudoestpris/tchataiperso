FROM nousresearch/hermes-agent@sha256:bc79a80fc9cb97521f4380c5d5b2ad88e2469e50fc1d5027339bbb42cc206854

COPY apply_mission_context_patch.py /tmp/apply_mission_context_patch.py
RUN python3 /tmp/apply_mission_context_patch.py && rm -f /tmp/apply_mission_context_patch.py
COPY 00-clair-config /etc/cont-init.d/00-clair-config
RUN chmod 0755 /etc/cont-init.d/00-clair-config
