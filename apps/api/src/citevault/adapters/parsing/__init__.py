"""Convert policy source files to citable sections."""

from citevault.adapters.parsing.handbook import parse_handbook
from citevault.adapters.parsing.markdown import parse_markdown
from citevault.domain.evidence import ParsedFile
from citevault.domain.policy import SourceType


def parse_public_source(kind: SourceType, content: bytes) -> ParsedFile:
    match kind:
        case SourceType.PDF:
            return parse_handbook(content)
        case SourceType.MARKDOWN:
            return parse_markdown(content)
