"""create task projection"""

from alembic import op

revision = "0001"
down_revision = None


def upgrade() -> None:
    op.execute("""
        CREATE TABLE task_projection (
            task_id      uuid        PRIMARY KEY,
            user_id      uuid        NOT NULL,
            status       text        NOT NULL
                         CHECK (status IN ('pending', 'in_progress', 'completed')),
            version      integer     NOT NULL CHECK (version > 0),
            created_at   timestamptz NOT NULL,
            completed_at timestamptz,
            deleted      boolean     NOT NULL
        )
    """)
    op.execute("""
        CREATE INDEX task_projection_user_id_idx ON task_projection (user_id) WHERE NOT deleted
    """)


def downgrade() -> None:
    op.execute("DROP TABLE task_projection")
